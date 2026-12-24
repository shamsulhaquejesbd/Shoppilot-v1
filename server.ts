import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { GoogleGenAI } from '@google/genai';

const PORT = 3000;
const HOST = '0.0.0.0';
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_CATALOG_ITEMS = 400;
const MAX_BASE64_BYTES = 7 * 1024 * 1024; // ~5MB raw image

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

function stripApostrophes(value: string): string {
  return value.replace(/['\u2018\u2019\u02BC`]/g, '').replace(/\s{2,}/g, ' ').trim();
}

interface CatalogEntry {
  id: string;
  name: string;
  brand: string;
  category: string;
  barcode: string;
}

function sanitizeCatalog(raw: unknown): CatalogEntry[] {
  if (!Array.isArray(raw)) return [];
  const items: CatalogEntry[] = [];
  for (const entry of raw.slice(0, MAX_CATALOG_ITEMS)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = sanitizeText(obj.id, 60);
    const name = sanitizeText(obj.name, 140);
    if (!id || !name) continue;
    items.push({
      id,
      name,
      brand: sanitizeText(obj.brand, 60),
      category: sanitizeText(obj.category, 60),
      barcode: sanitizeText(obj.barcode, 60),
    });
  }
  return items;
}

function normalizeBox2d(raw: unknown): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((v) => Number(v));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const ymin = Math.max(0, Math.min(1000, Math.round(nums[0])));
  const xmin = Math.max(0, Math.min(1000, Math.round(nums[1])));
  const ymax = Math.max(0, Math.min(1000, Math.round(nums[2])));
  const xmax = Math.max(0, Math.min(1000, Math.round(nums[3])));
  if (ymax <= ymin || xmax <= xmin) return null;
  return [ymin, xmin, ymax, xmax];
}

function normalizeExpiryDate(raw: unknown): string {
  const s = sanitizeText(raw, 40);
  if (!s) return '';
  // YYYY-MM-DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  // DD/MM/YYYY or DD-MM-YYYY
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  // MM/YYYY or MM-YYYY (use last day of that month for expiry)
  m = s.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const mo = Number(m[1]);
    const y = Number(m[2]);
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12) {
      const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
  }
  // YYYY-MM
  m = s.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12) {
      const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
  }
  return '';
}

function normalizePrice(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw * 100) / 100;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^\d.]/g, '');
    const n = parseFloat(cleaned);
    if (Number.isFinite(n) && n > 0) return Math.round(n * 100) / 100;
  }
  return 0;
}

async function runWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /503|500|overloaded|temporarily|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.post('/api/scan-product', async (req, res) => {
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const rawImage = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      const rawMime = typeof body?.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : 'image/jpeg';

      if (!rawImage) {
        return res.status(400).json({ success: false, error: 'Image data is required.' });
      }
      if (!ALLOWED_MIME_TYPES.has(rawMime)) {
        return res.status(400).json({ success: false, error: 'Unsupported image format. Please use JPEG, PNG, or WebP.' });
      }

      // Strip data URL prefix if client sent one
      const base64Data = rawImage.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
      if (!base64Data || base64Data.length > MAX_BASE64_BYTES) {
        return res.status(400).json({ success: false, error: 'Image is empty or too large (max 5 MB).' });
      }
      if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64Data)) {
        return res.status(400).json({ success: false, error: 'Invalid base64 image encoding.' });
      }

      const ai = getGeminiClient();
      if (!ai) {
        return res.status(503).json({
          success: false,
          error: 'Image scanning service is not configured yet. Please set GEMINI_API_KEY in Settings > Secrets.',
        });
      }

      const catalog = sanitizeCatalog(body?.catalog);
      const validIds = new Set(catalog.map((c) => c.id));

      const catalogPromptSection = catalog.length
        ? `\nCatalog (id|name|brand):\n` +
          catalog.map((c) => `${c.id}|${stripApostrophes(c.name)}${c.brand ? `|${stripApostrophes(c.brand)}` : ''}`).join('\n')
        : '\nNo catalog provided.';

      const userPrompt = [
        'Fast retail/pharmacy package OCR + catalog match. Read English & Bengali text and dot-matrix batch labels.',
        'Extract: detectedText (short product name/strength/size ONLY; remove all apostrophes like \' so "ACME\'S" -> "ACMES"), detectedBengali (no apostrophes), batchNo, mfgDate, expiryDate (YYYY-MM-DD; MM/YYYY -> last day of month), mrpPrice (numeric IP/MRP Tk, 0 if missing), keywords (up to 6 short lowercase words, no apostrophes), box2d ([ymin,xmin,ymax,xmax] 0-1000 around main product name), and matches (top catalog IDs with confidence >= 80, max 8). Never invent catalog IDs.',
        catalogPromptSection,
      ].join('\n');

      const interaction = await runWithRetry(() =>
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          system_instruction:
            'Fast JSON-only OCR and product matcher. Strip apostrophes from product names and keywords.',
          input: [
            {
              type: 'image',
              mime_type: rawMime,
              data: base64Data,
            },
            {
              type: 'text',
              text: userPrompt,
            },
          ],
          generation_config: {
            thinking_level: 'minimal',
          },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                detectedText: { type: 'string' },
                detectedBengali: { type: 'string' },
                batchNo: { type: 'string' },
                mfgDate: { type: 'string' },
                expiryDate: { type: 'string' },
                mrpPrice: { type: 'number' },
                keywords: { type: 'array', items: { type: 'string' } },
                box2d: { type: 'array', items: { type: 'integer' } },
                matches: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      confidence: { type: 'integer' },
                    },
                    required: ['id', 'confidence'],
                  },
                },
              },
              required: ['detectedText', 'detectedBengali', 'batchNo', 'mfgDate', 'expiryDate', 'mrpPrice', 'keywords', 'box2d', 'matches'],
            },
          },
        })
      );

      const rawOutput = interaction.output_text?.trim() || '{}';
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawOutput) as Record<string, unknown>;
      } catch {
        return res.status(502).json({
          success: false,
          error: 'Could not interpret scan result. Please capture a clearer photo and try again.',
        });
      }

      const detectedText = stripApostrophes(sanitizeText(parsed.detectedText, 120));
      const detectedBengali = stripApostrophes(sanitizeText(parsed.detectedBengali, 120));
      const batchNo = sanitizeText(parsed.batchNo, 80);
      const mfgDate = sanitizeText(parsed.mfgDate, 40);
      const expiryDate = normalizeExpiryDate(parsed.expiryDate);
      const mrpPrice = normalizePrice(parsed.mrpPrice);
      const keywords = Array.isArray(parsed.keywords)
        ? parsed.keywords.map((k) => stripApostrophes(sanitizeText(k, 50))).filter(Boolean).slice(0, 8)
        : [];
      const box2d = normalizeBox2d(parsed.box2d);

      const seenMatchIds = new Set<string>();
      const matches: Array<{ id: string; confidence: number }> = [];
      if (Array.isArray(parsed.matches)) {
        for (const m of parsed.matches) {
          if (!m || typeof m !== 'object') continue;
          const mObj = m as Record<string, unknown>;
          const id = sanitizeText(mObj.id, 60);
          if (!id || !validIds.has(id) || seenMatchIds.has(id)) continue;
          const confidence = Math.max(0, Math.min(100, Math.round(Number(mObj.confidence) || 0)));
          if (confidence < 80) continue;
          seenMatchIds.add(id);
          matches.push({ id, confidence });
        }
      }
      matches.sort((a, b) => b.confidence - a.confidence);

      return res.json({
        success: true,
        detectedText,
        detectedBengali,
        batchNo,
        mfgDate,
        expiryDate,
        mrpPrice,
        keywords,
        box2d,
        matches: matches.slice(0, 8),
        catalogCount: catalog.length,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('scan-product error:', msg);
      if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
        return res.status(403).json({
          success: false,
          error: 'API key error. Please verify GEMINI_API_KEY in Settings > Secrets.',
        });
      }
      if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
        return res.status(429).json({
          success: false,
          error: 'Scan quota temporarily reached. Please wait a moment and try again.',
        });
      }
      return res.status(502).json({
        success: false,
        error: 'Unable to analyze the image right now. Please try again.',
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const rootDir = process.cwd();

  if (!isProd) {
    // Serve a lightweight /@vite/client shim without WebSocket HMR so the iframe
    // preview never throws an unhandled "WebSocket closed without opened" error.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== "." && url[0] !== "/")) return url;
  const pathname = url.replace(/[?#].*$/, "");
  const u = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (u.search ? "&" + u.search.slice(1) : "") + (u.hash || "");
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(rootDir, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`shoPPilot server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
