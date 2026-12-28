/**
 * Client-side browser OCR using Tesseract.js (WASM).
 * Works 100% statically on Firebase Hosting — zero server, zero Cloud Run,
 * zero Supabase Edge Function, and zero API keys required.
 */

import { createWorker, PSM } from 'tesseract.js';

let ocrWorkerPromise = null;
let activeWorker = null;

const GENERIC_TOKENS = new Set([
    'ml', 'gm', 'mg', 'kg', 'ltr', 'liter', 'litre', 'pcs', 'pc', 'pack', 'box', 'bottle',
    'tin', 'jar', 'tube', 'strip', 'tab', 'tablet', 'tablets', 'cap', 'capsule', 'capsules',
    'syrup', 'suspension', 'solution', 'drops', 'cream', 'gel', 'ointment', 'lotion', 'soap',
    'shampoo', 'oil', 'powder', 'sachet', 'new', 'extra', 'plus', 'pro', 'soft', 'care',
    'tk', 'mrp', 'ip', 'batch', 'mfg', 'exp', 'date', 'no', 'lot',
]);

function stripApostrophes(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/['\u2018\u2019\u02BC`]/g, '').replace(/\s{2,}/g, ' ').trim();
}

function isGenericWord(tok) {
    const t = String(tok || '').trim().toLowerCase();
    if (!t || t.length < 3) return true;
    if (GENERIC_TOKENS.has(t)) return true;
    if (/^\d+(?:\.\d+)?\s*(?:ml|gm|g|mg|kg|ltr|l|pcs|pc)?$/i.test(t)) return true;
    return false;
}

function normalizeToken(tok) {
    return stripApostrophes(String(tok || '').toLowerCase()).replace(/[^a-z0-9]/g, '');
}

function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let cur = [i];
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
        }
        for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
    }
    return prev[b.length];
}

function similarity(a, b) {
    const maxLen = Math.max(a.length, b.length);
    if (!maxLen) return 0;
    return 1 - levenshtein(a, b) / maxLen;
}

async function getOcrWorker(onProgress) {
    if (activeWorker) return activeWorker;
    if (!ocrWorkerPromise) {
        ocrWorkerPromise = (async () => {
            const worker = await createWorker('eng', 1, {
                logger: (m) => {
                    if (typeof onProgress === 'function' && m && m.status) {
                        const pct = typeof m.progress === 'number' ? Math.round(m.progress * 100) : null;
                        onProgress(m.status, pct);
                    }
                },
            });
            await worker.setParameters({
                tessedit_pageseg_mode: PSM.AUTO,
                preserve_interword_spaces: '1',
            });
            activeWorker = worker;
            return worker;
        })().catch((err) => {
            ocrWorkerPromise = null;
            throw err;
        });
    }
    return ocrWorkerPromise;
}

function loadImageElement(dataUrl) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Could not decode image for scanning.'));
        img.src = dataUrl;
    });
}

/**
 * Preprocesses an image on an HTML5 Canvas using min(R,G,B) channel so colored
 * ink (e.g. red/blue logos on white packaging) turns crisp dark black, followed by
 * percentile auto-leveling, gentle 3x3 smoothing (for dot-matrix stamps), and
 * optional binary thresholding.
 */
function buildPreprocessedCanvas(img, options = {}) {
    const {
        crop = { x: 0, y: 0, w: 1, h: 1 },
        maxDim = 1100,
        scale = 1,
        threshold = 0.62,
        blur = true,
        binary = true,
    } = options;

    const srcX = Math.max(0, Math.round(img.naturalWidth * crop.x));
    const srcY = Math.max(0, Math.round(img.naturalHeight * crop.y));
    const srcW = Math.max(1, Math.min(img.naturalWidth - srcX, Math.round(img.naturalWidth * crop.w)));
    const srcH = Math.max(1, Math.min(img.naturalHeight - srcY, Math.round(img.naturalHeight * crop.h)));

    let dstW = Math.round(srcW * scale);
    let dstH = Math.round(srcH * scale);
    if (Math.max(dstW, dstH) > maxDim) {
        const k = maxDim / Math.max(dstW, dstH);
        dstW = Math.max(1, Math.round(dstW * k));
        dstH = Math.max(1, Math.round(dstH * k));
    }

    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return canvas;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, dstW, dstH);

    const imgData = ctx.getImageData(0, 0, dstW, dstH);
    const d = imgData.data;
    const len = dstW * dstH;
    const lum = new Uint8Array(len);
    const hist = new Uint32Array(256);

    for (let i = 0; i < len; i++) {
        const p = i * 4;
        // Minimum RGB channel makes red/blue/green printed text dark on white boxes
        const v = Math.min(d[p], d[p + 1], d[p + 2]);
        lum[i] = v;
        hist[v]++;
    }

    // 2nd & 98th percentile auto-level
    const lowCut = len * 0.02;
    const highCut = len * 0.98;
    let acc = 0, minV = 0, maxV = 255;
    for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= lowCut) { minV = v; break; }
    }
    acc = 0;
    for (let v = 255; v >= 0; v--) {
        acc += hist[v];
        if (acc >= len - highCut) { maxV = v; break; }
    }
    const range = Math.max(1, maxV - minV);

    const stretched = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        const norm = (lum[i] - minV) / range;
        stretched[i] = Math.max(0, Math.min(255, Math.round(norm * 255)));
    }

    // Gentle 3x3 smoothing to connect dot-matrix inkjet dots & remove tiny grain
    let processed = stretched;
    if (blur && dstW > 4 && dstH > 4) {
        processed = new Uint8Array(len);
        for (let y = 1; y < dstH - 1; y++) {
            const row = y * dstW;
            for (let x = 1; x < dstW - 1; x++) {
                const idx = row + x;
                const sum =
                    stretched[idx - dstW - 1] + stretched[idx - dstW] * 2 + stretched[idx - dstW + 1] +
                    stretched[idx - 1] * 2 + stretched[idx] * 4 + stretched[idx + 1] * 2 +
                    stretched[idx + dstW - 1] + stretched[idx + dstW] * 2 + stretched[idx + dstW + 1];
                processed[idx] = sum >> 4;
            }
        }
    }

    const thrVal = Math.round(threshold * 255);
    for (let i = 0; i < len; i++) {
        const out = binary ? (processed[i] >= thrVal ? 255 : 0) : processed[i];
        const p = i * 4;
        d[p] = out;
        d[p + 1] = out;
        d[p + 2] = out;
        d[p + 3] = 255;
    }

    ctx.putImageData(imgData, 0, 0);
    return canvas;
}

function normalizeExpiryFromDateMatch(monthStr, yearStr, dayStr) {
    const cleanNum = (s) => String(s || '').replace(/[oO]/g, '0').replace(/[lI|]/g, '1');
    const y = Number(cleanNum(yearStr));
    const mo = Number(cleanNum(monthStr));
    if (!Number.isFinite(y) || !Number.isFinite(mo) || y < 2000 || y > 2100 || mo < 1 || mo > 12) return '';
    if (dayStr) {
        const d = Number(cleanNum(dayStr));
        if (d >= 1 && d <= 31) {
            return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
    }
    const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

function parsePackagingFields(combinedText) {
    const text = String(combinedText || '');
    let batchNo = '';
    let mfgDate = '';
    let expiryDate = '';
    let mrpPrice = 0;

    // Batch / Lot number
    const batchMatch = text.match(/(?:batch|baten|b\.?\s*no|lot|b\/n)[^\nA-Za-z0-9]{0,8}(?:no\.?[^\nA-Za-z0-9]{0,6})?([A-Za-z0-9][A-Za-z0-9-]{4,18})/i);
    if (batchMatch && /\d{4,}/.test(batchMatch[1])) {
        batchNo = batchMatch[1].replace(/[.,;:]+$/, '').trim();
    } else {
        const longNum = text.match(/\b(\d{7,12})\b/);
        if (longNum) batchNo = longNum[1];
    }

    // Mfg date (MM/YYYY or DD/MM/YYYY)
    const mfgMatch = text.match(/(?:mfg|mfd|manuf)[^0-9\n]{0,12}(\d{1,2})[\s/.\-|](\d{4})/i);
    if (mfgMatch) {
        const mo = Number(mfgMatch[1]);
        const y = Number(mfgMatch[2]);
        if (mo >= 1 && mo <= 12 && y >= 2000 && y <= 2100) {
            mfgDate = `${String(mo).padStart(2, '0')}/${y}`;
        }
    }

    // Expiry date (DD/MM/YYYY or MM/YYYY)
    const expFull = text.match(/(?:exp|expiry|use\s*before)[^0-9\n]{0,12}(\d{1,2})[\s/.\-|](\d{1,2})[\s/.\-|](\d{4})/i);
    if (expFull) {
        expiryDate = normalizeExpiryFromDateMatch(expFull[2], expFull[3], expFull[1]);
    } else {
        const expMy = text.match(/(?:exp|expiry|use\s*before)[^0-9\n]{0,12}(\d{1,2})[\s/.\-|](\d{4})/i);
        if (expMy) {
            expiryDate = normalizeExpiryFromDateMatch(expMy[1], expMy[2]);
        }
    }

    // MRP / IP / Tk price
    const priceMatch = text.match(/(?:mrp|ip\s*tk|tk|price|rs)[^0-9\n]{0,10}(\d{1,5}(?:[.,]\d{1,2})?)/i);
    if (priceMatch) {
        const n = parseFloat(priceMatch[1].replace(',', '.'));
        if (Number.isFinite(n) && n > 0 && n < 50000) mrpPrice = Math.round(n * 100) / 100;
    }

    return { batchNo, mfgDate, expiryDate, mrpPrice };
}

function extractProductKeywordsAndText(rawText) {
    const cleaned = stripApostrophes(
        String(rawText || '')
            .replace(/[^A-Za-z0-9\s./-]/g, ' ')
            .replace(/\s+/g, ' ')
    );
    const words = cleaned.split(/\s+/).filter(Boolean);
    const keywords = [];
    const seen = new Set();

    for (const w of words) {
        if (/^\d+[./-]\d+/.test(w)) continue; // skip dates (10/2026) and decimal prices (70.00)
        const low = w.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!low || low.length < 2) continue;
        if (/^(batch|baten|mfg|exp|date|tk|mrp|ip|lot|no)$/.test(low)) continue;
        if (/^\d{4,}$/.test(low)) continue; // skip batch numbers / years
        if (low.length >= 3 && !seen.has(low)) {
            seen.add(low);
            keywords.push(low);
        }
        if (keywords.length >= 8) break;
    }

    // Extract size token like 100ml / 50gm
    const sizeMatch = cleaned.match(/\b(\d+(?:\.\d+)?)\s*(ml|gm|g|mg|kg|ltr|l)\b/i);
    const sizeStr = sizeMatch ? `${sizeMatch[1]} ${sizeMatch[2].toLowerCase()}` : '';

    // Pick distinctive product words (non-generic, alpha-containing)
    const nameWords = words.filter((w) => {
        const low = normalizeToken(w);
        return low.length >= 3 && /[a-z]{3,}/.test(low) && !isGenericWord(low);
    }).slice(0, 4);

    const detectedText = stripApostrophes([...nameWords, sizeStr].filter(Boolean).join(' ')).slice(0, 80);
    return { detectedText, keywords, ocrTokens: words.map(normalizeToken).filter((t) => t.length >= 2) };
}

function matchCatalogItems(ocrTokens, combinedRawLower, catalog, minConfidence = 80) {
    if (!Array.isArray(catalog) || !catalog.length || !ocrTokens.length) return [];

    const distinctiveOcr = Array.from(new Set(ocrTokens.filter((t) => t.length >= 3 && !isGenericWord(t))));
    if (!distinctiveOcr.length) return [];

    const ocrNumbers = new Set((combinedRawLower.match(/\b\d{2,4}\b/g) || []));
    const scored = [];

    for (const p of catalog) {
        const pNameClean = stripApostrophes(p.name || '').toLowerCase();
        const pBrandClean = stripApostrophes(p.brand || '').toLowerCase();
        const pWords = Array.from(
            new Set(`${pNameClean} ${pBrandClean}`.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !isGenericWord(w)))
        );
        if (!pWords.length) continue;

        let matchedCount = 0;
        let weightSum = 0;
        let totalWeight = 0;

        for (const pw of pWords) {
            const w = pw.length >= 5 ? 1.4 : 1.0;
            totalWeight += w;
            let bestSim = 0;
            for (const ot of distinctiveOcr) {
                if (ot === pw) {
                    bestSim = 1;
                    break;
                }
                if (ot.includes(pw) || pw.includes(ot)) {
                    const ratio = Math.min(ot.length, pw.length) / Math.max(ot.length, pw.length);
                    if (ratio >= 0.72) bestSim = Math.max(bestSim, ratio);
                } else if (Math.min(ot.length, pw.length) >= 4) {
                    const sim = similarity(ot, pw);
                    if (sim >= 0.75) bestSim = Math.max(bestSim, sim);
                }
            }
            if (bestSim >= 0.75) {
                matchedCount++;
                weightSum += w * bestSim;
            }
        }

        if (matchedCount === 0) continue;

        // Require meaningful fraction of distinctive product words to match
        let conf = Math.round((weightSum / Math.max(1, totalWeight)) * 92);

        // Small boost when package volume/strength number (e.g., 100 in 100ml) matches too
        const pNumbers = pNameClean.match(/\b\d{2,4}\b/g) || [];
        if (pNumbers.length && pNumbers.some((n) => ocrNumbers.has(n))) {
            conf += 8;
        }
        // Small boost when >= 2 distinctive words match
        if (matchedCount >= 2) conf += 6;

        conf = Math.min(100, conf);
        if (conf >= minConfidence) {
            scored.push({ id: p.id, confidence: conf });
        }
    }

    scored.sort((a, b) => b.confidence - a.confidence);
    return scored.slice(0, 8);
}

function computeHighlightBox(lines, crop, imgW, imgH, matchedNameTokens) {
    if (!Array.isArray(lines) || !lines.length || !imgW || !imgH) return null;
    let bestLine = null;
    let bestScore = 0;

    for (const ln of lines) {
        const txt = normalizeToken(ln.text || '');
        if (!txt || txt.length < 3 || !ln.bbox) continue;
        let sc = 0;
        for (const tok of matchedNameTokens) {
            if (tok.length >= 3 && !isGenericWord(tok) && txt.includes(tok)) sc += tok.length;
        }
        if (sc > bestScore) {
            bestScore = sc;
            bestLine = ln;
        }
    }

    if (!bestLine || !bestLine.bbox) return null;
    const { x0, y0, x1, y1 } = bestLine.bbox;
    const xmin = Math.round((crop.x + (x0 / imgW) * crop.w) * 1000);
    const ymin = Math.round((crop.y + (y0 / imgH) * crop.h) * 1000);
    const xmax = Math.round((crop.x + (x1 / imgW) * crop.w) * 1000);
    const ymax = Math.round((crop.y + (y1 / imgH) * crop.h) * 1000);
    if (xmax <= xmin || ymax <= ymin) return null;
    return [
        Math.max(0, Math.min(1000, ymin)),
        Math.max(0, Math.min(1000, xmin)),
        Math.max(0, Math.min(1000, ymax)),
        Math.max(0, Math.min(1000, xmax)),
    ];
}

/**
 * Runs fast dual-pass client-side OCR in the browser using Tesseract.js.
 * Pass 1: Center package crop (strong min-RGB threshold for colored logos like red/blue titles).
 * Pass 2: Full frame (captures dot-matrix Batch No., Mfg. Date, Exp. Date, IP/MRP Tk.).
 */
export async function runLocalBrowserOcr(dataUrl, catalog, options = {}) {
    const { onStatus, fastSinglePass = false } = options;
    const worker = await getOcrWorker(onStatus);
    const img = await loadImageElement(dataUrl);

    const centerCrop = { x: 0.04, y: 0.22, w: 0.92, h: 0.52 };
    const titleCanvas = buildPreprocessedCanvas(img, {
        crop: centerCrop,
        maxDim: 1100,
        scale: 1.6,
        threshold: 0.62,
        blur: true,
        binary: true,
    });

    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
    const titleRes = await worker.recognize(titleCanvas);
    const titleText = (titleRes && titleRes.data && titleRes.data.text) || '';
    const titleLines = (titleRes && titleRes.data && titleRes.data.lines) || [];

    let fullText = '';
    if (!fastSinglePass) {
        const fullCanvas = buildPreprocessedCanvas(img, {
            crop: { x: 0, y: 0, w: 1, h: 1 },
            maxDim: 1000,
            scale: 1,
            threshold: 0.68,
            blur: false,
            binary: true,
        });
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
        const fullRes = await worker.recognize(fullCanvas);
        fullText = (fullRes && fullRes.data && fullRes.data.text) || '';
    }

    const combinedText = `${titleText}\n${fullText}`.trim();
    const { batchNo, mfgDate, expiryDate, mrpPrice } = parsePackagingFields(combinedText);
    const { detectedText, keywords, ocrTokens } = extractProductKeywordsAndText(titleText || fullText);
    const matches = matchCatalogItems(ocrTokens, combinedText.toLowerCase(), catalog, 80);

    const box2d = computeHighlightBox(
        titleLines,
        centerCrop,
        titleCanvas.width,
        titleCanvas.height,
        ocrTokens
    );

    return {
        success: true,
        engine: 'local-ocr',
        detectedText,
        detectedBengali: '',
        batchNo,
        mfgDate,
        expiryDate,
        mrpPrice,
        keywords,
        box2d,
        matches,
        catalogCount: Array.isArray(catalog) ? catalog.length : 0,
    };
}
