/**
 * shoPPilot - Strip & Screenshot Product Scanner
 * Separate from barcode scanner (quickSaleScanner.js remains untouched).
 * Supports live camera capture, screenshot/photo upload, mobile camera input,
 * clipboard paste (Ctrl+V), and drag-and-drop.
 * Highlights detected product text on the captured image and displays an
 * interactive matched product list for Quick Sale & Quick Purchase.
 */

import { runLocalBrowserOcr } from './localOcr.js';

let stripTarget = 'qs'; // 'qs' | 'qp'
let stripStream = null;
let stripFacingMode = 'environment';
let stripCameraDevices = [];
let stripActiveDeviceId = null;
let stripTorchOn = false;
let stripIsScanning = false;
let stripMultiScan = false;
let stripLastBox2d = null;
let stripCatalogCache = [];
let stripCurrentMatches = [];
let stripShowAllCatalog = false;
let stripFilterText = '';
let stripDetectedMeta = { detectedText: '', detectedBengali: '', batchNo: '', mfgDate: '', expiryDate: '', mrpPrice: 0, keywords: [], allText: '' };
let stripAbortController = null;
let stripAutoScanTimer = null;
let stripAutoScanPaused = false;
let stripLiveErrorCount = 0;
let pasteListenerBound = false;

function isBn() {
    try {
        return typeof window.getAppLanguage === 'function' && window.getAppLanguage() === 'bn';
    } catch (_) {
        return false;
    }
}

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function stripApostrophes(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/['\u2018\u2019\u02BC`]/g, '').replace(/\s{2,}/g, ' ').trim();
}

function isStaticFirebaseHost() {
    const host = (typeof window !== 'undefined' && window.location && window.location.hostname) || '';
    return /(?:web\.app|firebaseapp\.com)$/i.test(host);
}

async function scanImageWithBestEngine(dataUrl, base64, mimeType, catalogPayload, signal, fastMode = false) {
    const onOcrStatus = (status, pct) => {
        if (status === 'loading tesseract core' || status === 'loading language traineddata') {
            const pillText = document.getElementById('stripLiveStatusText');
            const subEl = document.getElementById('stripResultSubtitle');
            const label = pct !== null ? `Loading scanner (${pct}%)...` : 'Loading scanner...';
            if (pillText && fastMode) pillText.textContent = label;
            if (subEl && !fastMode) subEl.textContent = label;
        }
    };

    // On static Firebase Hosting, run 100% client-side browser OCR directly —
    // zero Cloud Run, zero Supabase Edge Function, and zero API keys required.
    if (isStaticFirebaseHost()) {
        return await runLocalBrowserOcr(dataUrl, catalogPayload, {
            fastSinglePass: fastMode,
            onStatus: onOcrStatus,
        });
    }

    // In local / Node.js server preview (server.ts), try fast /api/scan-product first
    // and fall back automatically to in-browser OCR if unavailable or unconfigured.
    try {
        const resp = await fetch('/api/scan-product', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify({ imageBase64: base64, mimeType, catalog: catalogPayload }),
        });
        const contentType = String(resp.headers.get('content-type') || '');
        if (contentType.includes('application/json')) {
            const data = await resp.json().catch(() => null);
            if (resp.ok && data && data.success) {
                return data;
            }
            if (resp.status !== 404 && resp.status !== 503 && data && data.error) {
                return data;
            }
        }
    } catch (err) {
        if (err && err.name === 'AbortError') throw err;
    }

    return await runLocalBrowserOcr(dataUrl, catalogPayload, {
        fastSinglePass: fastMode,
        onStatus: onOcrStatus,
    });
}

function formatPrice(val) {
    const num = parseFloat(val) || 0;
    if (typeof window.formatBD === 'function') return window.formatBD(num);
    return num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function playFeedbackChime(success = true) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') ctx.resume();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        const now = ctx.currentTime;
        if (success) {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(1568, now);
            osc.frequency.setValueAtTime(2093, now + 0.065);
            gain.gain.setValueAtTime(0.16, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
            osc.start(now);
            osc.stop(now + 0.18);
        } else {
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(340, now);
            gain.gain.setValueAtTime(0.14, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
            osc.start(now);
            osc.stop(now + 0.24);
        }
    } catch (_) {}
    try {
        if (navigator.vibrate) navigator.vibrate(success ? [40] : [50, 40, 70]);
    } catch (_) {}
}

function normalizeProduct(p, target) {
    if (!p) return null;
    const id = String(p.id || p.Product_ID || p.product_id || '').trim();
    const name = String(p.name || p.Product_Name || p.product_name || '').trim();
    if (!id || !name) return null;
    const brand = String(p.brand || p.Brand_Name || p.brand_name || '').trim();
    const category = String(p.category || p.Category_Name || p.category_name || '').trim();
    const barcode = String(p.barcode || p.Barcode || '').trim();
    const batch = String(p.batch || p.batch_no || p.Batch_No || 'BT-STOCK').trim();
    const upc = parseInt(p.upc || p.UPC || p.Pack_Size || p.pack_size || p.Carton_Size || 1, 10) || 1;
    const stock = parseFloat(p.stock ?? p.Stock ?? 0) || 0;
    const price = target === 'qp'
        ? (parseFloat(p.Cost_Price ?? p.cost_price ?? p.Unit_Price ?? p.unit_price ?? p.cost ?? p.price ?? 0) || 0)
        : (parseFloat(p.price ?? p.Sale_Price ?? p.sale_price ?? p.Unit_Price ?? p.unit_price ?? 0) || 0);
    return { id, name, brand, category, barcode, batch, upc, stock, price };
}

async function loadCatalogForTarget(target) {
    let rawList = [];
    if (typeof window.getStripScanProducts === 'function') {
        const list = window.getStripScanProducts(target);
        if (Array.isArray(list) && list.length) rawList = list;
    }

    if (!rawList.length && window.BackendService) {
        try {
            if (target === 'qs' && typeof window.BackendService.getBatchesForSale === 'function') {
                const wh = document.getElementById('qs_warehouse')?.value || 'W001';
                rawList = (await window.BackendService.getBatchesForSale(wh)) || [];
            } else if (typeof window.BackendService.getData === 'function') {
                rawList = (await window.BackendService.getData('Products')) || [];
            }
        } catch (_) {}
    }

    const seen = new Set();
    const normalized = [];
    for (const item of rawList) {
        const norm = normalizeProduct(item, target);
        if (!norm) continue;
        // For Quick Sale keep distinct id+batch combos; for Quick Purchase dedupe by id
        const key = target === 'qs' ? `${norm.id}__${norm.batch}` : norm.id;
        if (seen.has(key)) continue;
        seen.add(key);
        normalized.push(norm);
    }
    return normalized;
}

const GENERIC_MATCH_TOKENS = new Set([
    'ml', 'gm', 'mg', 'kg', 'ltr', 'liter', 'litre', 'pcs', 'pc', 'pack', 'box', 'bottle',
    'tin', 'jar', 'tube', 'strip', 'tab', 'tablet', 'tablets', 'cap', 'capsule', 'capsules',
    'syrup', 'suspension', 'solution', 'drops', 'cream', 'gel', 'ointment', 'lotion', 'soap',
    'shampoo', 'oil', 'powder', 'sachet', 'new', 'extra', 'plus', 'pro', 'soft', 'care', 'tk', 'mrp', 'ip',
]);

function isGenericToken(tok) {
    const t = String(tok || '').trim().toLowerCase();
    if (!t || t.length < 3) return true;
    if (GENERIC_MATCH_TOKENS.has(t)) return true;
    // Pure numbers or number+unit like "100", "100ml", "100 ml", "50gm"
    if (/^\d+(?:\.\d+)?\s*(?:ml|gm|g|mg|kg|ltr|l|pcs|pc)?$/i.test(t)) return true;
    return false;
}

function scoreLocalMatch(prod, terms) {
    if (!terms.length) return 0;
    const haystack = stripApostrophes(`${prod.name} ${prod.brand} ${prod.category} ${prod.barcode} ${prod.id}`).toLowerCase();
    const nameLower = stripApostrophes(prod.name).toLowerCase();
    let score = 0;
    let hits = 0;
    let distinctiveHits = 0;
    for (const rawTerm of terms) {
        const t = stripApostrophes(rawTerm).toLowerCase();
        if (t.length < 2) continue;
        const generic = isGenericToken(t);
        if (nameLower === t) {
            score += 95;
            hits++;
            if (!generic) distinctiveHits++;
        } else if (nameLower.includes(t)) {
            if (!generic) {
                score += t.length >= 4 ? 42 : 24;
                distinctiveHits++;
            } else {
                score += 6;
            }
            hits++;
        } else if (haystack.includes(t)) {
            if (!generic) {
                score += 20;
                distinctiveHits++;
            } else {
                score += 4;
            }
            hits++;
        } else if (!generic && t.length >= 4) {
            // Prefix fuzzy check (e.g. sompraz / sompra)
            const stem = t.slice(0, Math.max(4, t.length - 1));
            if (haystack.includes(stem)) {
                score += 14;
                hits++;
                distinctiveHits++;
            }
        }
    }
    if (!hits || !distinctiveHits) return 0;
    return Math.min(92, Math.round(score + (hits >= 2 && distinctiveHits >= 1 ? 12 : 0)));
}

const MIN_SCAN_MATCH_CONFIDENCE = 80;

function buildCombinedMatches(catalog, serverMatches, meta) {
    const byId = new Map();
    for (const p of catalog) {
        if (!byId.has(p.id)) byId.set(p.id, []);
        byId.get(p.id).push(p);
    }

    const resultKeys = new Set();
    const merged = [];

    // 1. Server-ranked matches first (supports multi-batch items in Quick Sale)
    for (const m of serverMatches || []) {
        const conf = Math.round(Number(m.confidence) || 0);
        if (conf < MIN_SCAN_MATCH_CONFIDENCE) continue;
        const group = byId.get(m.id);
        if (!group) continue;
        for (const prod of group) {
            const key = `${prod.id}__${prod.batch}`;
            if (resultKeys.has(key)) continue;
            resultKeys.add(key);
            merged.push({
                product: prod,
                confidence: conf,
                reason: m.reason || '',
                source: 'matched',
            });
        }
    }

    // 2. Augment with local fuzzy matching across full catalog (handles catalogs > 400 items)
    const tokenSet = new Set();
    const pushTokens = (text) => {
        if (!text) return;
        const clean = String(text).trim().toLowerCase();
        if (clean.length >= 2) tokenSet.add(clean);
        clean.split(/[\s\-_/,.;:()]+/).forEach((tok) => {
            if (tok.length >= 2) tokenSet.add(tok);
        });
    };
    pushTokens(meta.detectedText);
    pushTokens(meta.detectedBengali);
    (meta.keywords || []).forEach(pushTokens);
    const terms = Array.from(tokenSet);

    if (terms.length) {
        const localCandidates = [];
        for (const prod of catalog) {
            const key = `${prod.id}__${prod.batch}`;
            if (resultKeys.has(key)) continue;
            const s = scoreLocalMatch(prod, terms);
            if (s >= MIN_SCAN_MATCH_CONFIDENCE) {
                localCandidates.push({
                    product: prod,
                    confidence: s,
                    reason: isBn() ? 'নামের সাথে মিলেছে' : 'Keyword match',
                    source: 'keyword',
                });
            }
        }
        localCandidates.sort((a, b) => b.confidence - a.confidence);
        for (const c of localCandidates.slice(0, 12)) {
            const key = `${c.product.id}__${c.product.batch}`;
            if (resultKeys.has(key)) continue;
            resultKeys.add(key);
            merged.push(c);
        }
    }

    merged.sort((a, b) => b.confidence - a.confidence);
    return merged.filter((m) => m.confidence >= MIN_SCAN_MATCH_CONFIDENCE).slice(0, 20);
}

function updateModalLanguageLabels() {
    const bn = isBn();
    const titleEl = document.getElementById('stripScannerTitle');
    if (titleEl) {
        const modeLabel = stripTarget === 'qp'
            ? (bn ? 'পাতা স্ক্যান করুন (ক্রয়)' : 'Scan Strip / Photo (Purchase)')
            : (bn ? 'পাতা স্ক্যান করুন (বিক্রয়)' : 'Scan Strip / Photo (Sale)');
        titleEl.textContent = modeLabel;
    }
    const captureBtnText = document.getElementById('stripCaptureBtnText');
    if (captureBtnText) captureBtnText.textContent = bn ? 'স্ক্যান করুন' : 'Capture & Scan';
    const uploadBtnText = document.getElementById('stripUploadBtnText');
    if (uploadBtnText) uploadBtnText.textContent = bn ? 'ছবি / স্ক্রিনশট' : 'Upload Photo';
    const retakeBtnText = document.getElementById('stripRetakeBtnText');
    if (retakeBtnText) retakeBtnText.textContent = bn ? 'আবার স্ক্যান' : 'Scan Again';
    const multiText = document.getElementById('stripMultiScanLabel');
    if (multiText) multiText.textContent = bn ? 'মাল্টি' : 'Multi';
}

function setSheetState(mode, options = {}) {
    const sheet = document.getElementById('stripResultSheet');
    const iconEl = document.getElementById('stripResultIcon');
    const titleEl = document.getElementById('stripResultTitle');
    const subEl = document.getElementById('stripResultSubtitle');
    const keywordsEl = document.getElementById('stripDetectedKeywords');
    const listWrap = document.getElementById('stripProductListWrap');
    const filterWrap = document.getElementById('stripFilterWrap');
    const errorEl = document.getElementById('stripSheetError');

    if (!sheet || !iconEl || !titleEl || !subEl) return;

    sheet.classList.remove('mode-idle', 'mode-scanning', 'mode-found', 'mode-nomatch', 'mode-error');
    sheet.classList.add(`mode-${mode}`);

    if (errorEl) errorEl.style.display = 'none';
    const bn = isBn();

    if (mode === 'idle') {
        iconEl.innerHTML = '<i class="fas fa-camera"></i>';
        titleEl.textContent = bn ? 'পণ্য বা পাতা স্ক্যান করুন' : 'Ready to Scan Product';
        subEl.textContent = bn
            ? 'ক্যামেরায় ধরুন অথবা স্ক্রিনশট/ছবি আপলোড করুন (Ctrl+V পেস্টও চলবে)'
            : 'Point camera at strip/box, upload a screenshot, or press Ctrl+V to paste';
        if (keywordsEl) keywordsEl.innerHTML = '';
        if (listWrap) listWrap.style.display = 'none';
        if (filterWrap) filterWrap.style.display = 'none';
    } else if (mode === 'scanning') {
        iconEl.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        titleEl.textContent = bn ? 'ছবি বিশ্লেষণ করা হচ্ছে...' : 'Scanning product...';
        subEl.textContent = bn
            ? `${stripCatalogCache.length}টি পণ্যের সাথে মিলানো হচ্ছে`
            : `Matching against ${stripCatalogCache.length} store products`;
        if (keywordsEl) keywordsEl.innerHTML = '';
        if (listWrap) listWrap.style.display = 'none';
        if (filterWrap) filterWrap.style.display = 'none';
    } else if (mode === 'found') {
        const displayName = options.displayName || (bn ? 'পণ্য' : 'Product');
        iconEl.innerHTML = '<i class="fas fa-check"></i>';
        titleEl.textContent = bn
            ? `${displayName} — পাওয়া গেছে!`
            : `${displayName} — Found!`;
        const matchCount = stripCurrentMatches.length;
        subEl.textContent = bn
            ? `${stripCatalogCache.length}টি পণ্য থেকে ${matchCount}টি মিল পাওয়া গেছে — সিলেক্ট করুন`
            : `Found ${matchCount} match${matchCount === 1 ? '' : 'es'} from ${stripCatalogCache.length} products — select below`;
        if (listWrap) listWrap.style.display = 'block';
        if (filterWrap) filterWrap.style.display = 'flex';
        renderKeywordsBar();
        renderProductSelectionList();
    } else if (mode === 'nomatch') {
        const displayName = options.displayName || '';
        iconEl.innerHTML = '<i class="fas fa-search"></i>';
        titleEl.textContent = displayName
            ? (bn ? `${displayName} — স্টকে মিল নেই` : `${displayName} — No Exact Match`)
            : (bn ? 'পণ্য শনাক্ত করা যায়নি' : 'Could Not Read Product');
        subEl.textContent = bn
            ? 'তালিকা থেকে পণ্য খুঁজুন বা আরও পরিষ্কার ছবি তুলুন'
            : 'Search your catalog below or try a clearer photo';
        if (listWrap) listWrap.style.display = 'block';
        if (filterWrap) filterWrap.style.display = 'flex';
        renderKeywordsBar();
        renderProductSelectionList();
    } else if (mode === 'error') {
        iconEl.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';
        titleEl.textContent = bn ? 'স্ক্যান করা যায়নি' : 'Scan Error';
        subEl.textContent = options.message || (bn ? 'দয়া করে আবার চেষ্টা করুন' : 'Please try again.');
        if (errorEl) {
            errorEl.textContent = options.message || '';
            errorEl.style.display = 'block';
        }
        if (keywordsEl) keywordsEl.innerHTML = '';
        if (listWrap) listWrap.style.display = 'block';
        if (filterWrap) filterWrap.style.display = 'flex';
        renderProductSelectionList();
    }
}

function renderKeywordsBar() {
    const keywordsEl = document.getElementById('stripDetectedKeywords');
    if (!keywordsEl) return;
    const bn = isBn();
    const chips = [];
    const metaBadges = [];
    if (stripDetectedMeta.batchNo) {
        metaBadges.push({ label: `${bn ? 'ব্যাচ' : 'Batch'}: ${stripDetectedMeta.batchNo}`, icon: 'fa-hashtag' });
    }
    if (stripDetectedMeta.expiryDate) {
        metaBadges.push({ label: `${bn ? 'মেয়াদ' : 'Exp'}: ${stripDetectedMeta.expiryDate}`, icon: 'fa-calendar-times' });
    }
    if (stripDetectedMeta.mfgDate) {
        metaBadges.push({ label: `${bn ? 'উৎপাদন' : 'Mfg'}: ${stripDetectedMeta.mfgDate}`, icon: 'fa-calendar-check' });
    }
    if (stripDetectedMeta.mrpPrice > 0) {
        metaBadges.push({ label: `MRP: ৳${formatPrice(stripDetectedMeta.mrpPrice)}`, icon: 'fa-money-bill-wave' });
    }
    if (stripDetectedMeta.detectedText) chips.push(stripDetectedMeta.detectedText);
    if (stripDetectedMeta.detectedBengali && stripDetectedMeta.detectedBengali !== stripDetectedMeta.detectedText) {
        chips.push(stripDetectedMeta.detectedBengali);
    }
    for (const kw of stripDetectedMeta.keywords || []) {
        if (kw && !chips.some((c) => c.toLowerCase() === kw.toLowerCase())) {
            chips.push(kw);
        }
        if (chips.length >= 6) break;
    }
    if (!metaBadges.length && !chips.length) {
        keywordsEl.innerHTML = '';
        return;
    }
    const metaHtml = metaBadges.map((b) => `
        <span class="strip-kw-chip meta-chip">
            <i class="fas ${b.icon}"></i> ${escapeHtml(b.label)}
        </span>
    `).join('');
    const kwHtml = chips.map((chip, idx) => `
        <button type="button" class="strip-kw-chip" data-chip-idx="${idx}">
            <i class="fas fa-tag"></i> ${escapeHtml(chip)}
        </button>
    `).join('');
    keywordsEl.innerHTML = metaHtml + kwHtml;
    keywordsEl.querySelectorAll('button.strip-kw-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
            const idx = Number(btn.getAttribute('data-chip-idx'));
            if (chips[idx]) window.filterStripScanList(chips[idx]);
        });
    });
}

function renderProductSelectionList() {
    const container = document.getElementById('stripProductList');
    const toggleBtn = document.getElementById('stripShowAllBtn');
    if (!container) return;

    const bn = isBn();
    const filterQ = (stripFilterText || '').trim().toLowerCase();

    let rows = [];
    if (stripShowAllCatalog || (!stripCurrentMatches.length && filterQ)) {
        rows = stripCatalogCache
            .filter((p) => {
                if (!filterQ) return true;
                return (
                    p.name.toLowerCase().includes(filterQ) ||
                    p.id.toLowerCase().includes(filterQ) ||
                    p.brand.toLowerCase().includes(filterQ) ||
                    p.barcode.toLowerCase().includes(filterQ)
                );
            })
            .slice(0, 40)
            .map((p) => ({ product: p, confidence: 0, reason: '', source: 'catalog' }));
    } else {
        rows = stripCurrentMatches.filter((m) => {
            if (!filterQ) return true;
            const p = m.product;
            return (
                p.name.toLowerCase().includes(filterQ) ||
                p.id.toLowerCase().includes(filterQ) ||
                p.brand.toLowerCase().includes(filterQ) ||
                p.barcode.toLowerCase().includes(filterQ)
            );
        });
        // If user types a filter that yields 0 inside matched items, search full catalog smoothly
        if (!rows.length && filterQ) {
            rows = stripCatalogCache
                .filter((p) =>
                    p.name.toLowerCase().includes(filterQ) ||
                    p.id.toLowerCase().includes(filterQ) ||
                    p.brand.toLowerCase().includes(filterQ) ||
                    p.barcode.toLowerCase().includes(filterQ)
                )
                .slice(0, 25)
                .map((p) => ({ product: p, confidence: 0, reason: '', source: 'catalog' }));
        }
    }

    if (toggleBtn) {
        if (stripShowAllCatalog) {
            toggleBtn.textContent = bn ? 'মিলানো তালিকা দেখুন' : 'Matches Only';
        } else {
            toggleBtn.textContent = bn ? `সব পণ্য (${stripCatalogCache.length})` : `All (${stripCatalogCache.length})`;
        }
    }

    if (!rows.length) {
        container.innerHTML = `
            <div class="strip-empty-list">
                <i class="fas fa-box-open"></i>
                <div>${bn ? '৮০%+ মিলযুক্ত কোনো পণ্য পাওয়া যায়নি। সব পণ্য দেখতে All চাপুন বা উপরে খুঁজুন।' : 'No matching items (≥80%). Tap All to browse or search above.'}</div>
            </div>`;
        return;
    }

    container.innerHTML = rows.map((entry, idx) => {
        const p = entry.product;
        const isTop = idx === 0 && entry.source !== 'catalog' && entry.confidence >= 60;
        const badgeHtml = entry.confidence > 0
            ? `<span class="strip-match-badge ${isTop ? 'best' : ''}">${entry.confidence}% ${isTop ? (bn ? 'সেরা মিল' : 'Best') : (bn ? 'মিল' : 'Match')}</span>`
            : `<span class="strip-match-badge neutral">${bn ? 'ক্যাটালগ' : 'Catalog'}</span>`;
        const metaLine = stripTarget === 'qp'
            ? `${escapeHtml(p.id)}${p.brand ? ` • ${escapeHtml(p.brand)}` : ''} • ${bn ? 'প্যাক' : 'Pack'}: ${p.upc}`
            : `${escapeHtml(p.id)} • ${escapeHtml(p.batch)} • ${bn ? 'স্টক' : 'Stk'}: ${p.stock}`;
        const priceLabel = stripTarget === 'qp' ? (bn ? 'ক্রয়' : 'Cost') : '';

        return `
            <div class="strip-product-item ${isTop ? 'top-match' : ''}"
                 role="button"
                 tabindex="0"
                 data-row-idx="${idx}">
                <div class="strip-prod-main">
                    <div class="strip-prod-title-row">
                        <span class="strip-prod-name">${escapeHtml(p.name)}</span>
                        ${badgeHtml}
                    </div>
                    <div class="strip-prod-meta">${metaLine}</div>
                </div>
                <div class="strip-prod-right">
                    <div class="strip-prod-price">${priceLabel ? `<small>${priceLabel}</small> ` : ''}৳${formatPrice(p.price)}</div>
                    <button type="button" class="strip-select-btn" data-select-idx="${idx}">
                        <i class="fas fa-plus-circle"></i> ${bn ? 'নির্বাচন' : 'Select'}
                    </button>
                </div>
            </div>
        `;
    }).join('');

    container.querySelectorAll('.strip-product-item').forEach((rowEl) => {
        const idx = Number(rowEl.getAttribute('data-row-idx'));
        const entry = rows[idx];
        if (!entry) return;
        const pick = () => window.selectStripScannedProduct(entry.product.id, entry.product.batch);
        rowEl.addEventListener('click', pick);
        rowEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                pick();
            }
        });
        const btn = rowEl.querySelector('.strip-select-btn');
        if (btn) {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                pick();
            });
        }
    });
}

function positionDetectedHighlightBox() {
    const img = document.getElementById('stripCapturedImg');
    const box = document.getElementById('stripDetectedBox');
    const wrap = document.getElementById('stripViewportWrap');
    if (!img || !box || !wrap) return;

    if (!stripLastBox2d || img.style.display === 'none' || !img.naturalWidth || !img.naturalHeight) {
        box.style.display = 'none';
        return;
    }

    const wrapRect = wrap.getBoundingClientRect();
    if (!wrapRect.width || !wrapRect.height) {
        box.style.display = 'none';
        return;
    }

    // Compute exact rendered bounds for object-fit: contain
    const imgAspect = img.naturalWidth / img.naturalHeight;
    const wrapAspect = wrapRect.width / wrapRect.height;
    let renderW, renderH, offsetX, offsetY;

    if (imgAspect > wrapAspect) {
        renderW = wrapRect.width;
        renderH = wrapRect.width / imgAspect;
        offsetX = 0;
        offsetY = (wrapRect.height - renderH) / 2;
    } else {
        renderH = wrapRect.height;
        renderW = wrapRect.height * imgAspect;
        offsetX = (wrapRect.width - renderW) / 2;
        offsetY = 0;
    }

    const [ymin, xmin, ymax, xmax] = stripLastBox2d;
    const left = offsetX + (xmin / 1000) * renderW;
    const top = offsetY + (ymin / 1000) * renderH;
    const width = ((xmax - xmin) / 1000) * renderW;
    const height = ((ymax - ymin) / 1000) * renderH;

    // Add slight breathing room so glow frames the label cleanly like the reference screenshot
    const padX = Math.max(4, width * 0.03);
    const padY = Math.max(3, height * 0.12);

    box.style.left = `${Math.max(2, left - padX)}px`;
    box.style.top = `${Math.max(2, top - padY)}px`;
    box.style.width = `${Math.min(wrapRect.width - 4, width + padX * 2)}px`;
    box.style.height = `${Math.min(wrapRect.height - 4, height + padY * 2)}px`;
    box.style.display = 'block';
}

function stopAutoScanLoop() {
    if (stripAutoScanTimer) {
        clearTimeout(stripAutoScanTimer);
        stripAutoScanTimer = null;
    }
}

function scheduleNextAutoScan(delayMs = 900) {
    stopAutoScanLoop();
    if (stripAutoScanPaused || !stripStream || stripIsScanning) return;
    const modal = document.getElementById('stripScannerModal');
    if (!modal || modal.style.display === 'none') return;
    stripAutoScanTimer = setTimeout(() => {
        runLiveAutoScanTick();
    }, delayMs);
}

async function runLiveAutoScanTick() {
    if (stripAutoScanPaused || !stripStream || stripIsScanning) return;
    const modal = document.getElementById('stripScannerModal');
    if (!modal || modal.style.display === 'none') return;
    const video = document.getElementById('stripLiveVideo');
    if (!video || !video.videoWidth || !video.videoHeight || video.style.display === 'none') {
        scheduleNextAutoScan(500);
        return;
    }

    const compressed = compressImageToJpeg(video, 768, 0.72);
    if (!compressed || !compressed.base64) {
        scheduleNextAutoScan(700);
        return;
    }

    await analyzeLiveFrame(compressed.dataUrl, compressed.base64, compressed.mimeType);
}

async function analyzeLiveFrame(dataUrl, base64, mimeType) {
    if (!base64 || stripIsScanning) return;

    if (stripAbortController) {
        try { stripAbortController.abort(); } catch (_) {}
    }
    const myController = new AbortController();
    stripAbortController = myController;
    stripIsScanning = true;

    const pillText = document.getElementById('stripLiveStatusText');
    const bn = isBn();
    if (pillText) pillText.textContent = bn ? 'স্ক্যান হচ্ছে...' : 'Scanning camera frame...';

    try {
        if (!stripCatalogCache.length) {
            stripCatalogCache = await loadCatalogForTarget(stripTarget);
        }
        const catalogPayload = stripCatalogCache.slice(0, 400).map((p) => ({
            id: p.id,
            name: p.name,
            brand: p.brand,
            category: p.category,
            barcode: p.barcode,
        }));

        const data = await scanImageWithBestEngine(
            dataUrl,
            base64,
            mimeType,
            catalogPayload,
            stripAbortController.signal,
            true
        );

        // Immediately stop auto-scanning on config/auth/quota errors or repeated failures
        if (!data || !data.success) {
            stripLiveErrorCount++;
            if (stripLiveErrorCount >= 2) {
                stripAutoScanPaused = true;
                stopAutoScanLoop();
                if (pillText) pillText.textContent = bn ? 'ক্যামেরা চালু আছে (ম্যানুয়াল)' : 'Camera live (tap Capture)';
                stripShowAllCatalog = false;
                setSheetState('error', { message: (data && data.error) || 'Scanning service unavailable.' });
                return;
            }
            if (pillText) pillText.textContent = bn ? 'পুনরায় চেষ্টা হচ্ছে...' : 'Retrying scan...';
            return;
        }

        stripLiveErrorCount = 0;

        const meta = {
            detectedText: stripApostrophes(data.detectedText || ''),
            detectedBengali: stripApostrophes(data.detectedBengali || ''),
            batchNo: data.batchNo || '',
            mfgDate: data.mfgDate || '',
            expiryDate: data.expiryDate || '',
            mrpPrice: parseFloat(data.mrpPrice) || 0,
            keywords: Array.isArray(data.keywords) ? data.keywords.map(stripApostrophes).filter(Boolean) : [],
            allText: '',
        };
        const matches = buildCombinedMatches(stripCatalogCache, data.matches || [], meta);
        const hasBatchLabel = Boolean(meta.batchNo || meta.expiryDate);

        // Freeze camera once a product match OR a clear batch/expiry label (for Quick Purchase) is detected
        if (matches.length > 0 || (stripTarget === 'qp' && hasBatchLabel)) {
            stopAutoScanLoop();
            stopCameraStream();

            stripDetectedMeta = meta;
            stripLastBox2d = Array.isArray(data.box2d) && data.box2d.length === 4 ? data.box2d : null;
            stripCurrentMatches = matches;
            stripShowAllCatalog = false;
            stripFilterText = '';

            const capturedImg = document.getElementById('stripCapturedImg');
            const beam = document.getElementById('stripScanBeam');
            const pill = document.getElementById('stripLiveStatusPill');
            const captureBtn = document.getElementById('stripCaptureBtn');
            const retakeBtn = document.getElementById('stripRetakeBtn');

            if (capturedImg) {
                capturedImg.src = dataUrl;
                capturedImg.style.display = 'block';
                capturedImg.onload = () => positionDetectedHighlightBox();
                if (capturedImg.complete) requestAnimationFrame(() => positionDetectedHighlightBox());
            }
            if (beam) beam.style.display = 'none';
            if (pill) pill.style.display = 'none';
            if (captureBtn) captureBtn.style.display = 'none';
            if (retakeBtn) retakeBtn.style.display = 'inline-flex';

            const displayName = (bn && meta.detectedBengali)
                ? meta.detectedBengali
                : (meta.detectedText || meta.detectedBengali || (matches[0] ? matches[0].product.name : ''));
            if (matches.length > 0) {
                playFeedbackChime(true);
                setSheetState('found', { displayName });
            } else {
                playFeedbackChime(false);
                setSheetState('nomatch', { displayName: displayName || (meta.batchNo ? `Batch ${meta.batchNo}` : '') });
            }
        } else if (pillText) {
            pillText.textContent = meta.detectedText
                ? (bn ? `দেখা যাচ্ছে: ${meta.detectedText}` : `Seeing: ${meta.detectedText}`)
                : (bn ? 'পাতা ক্যামেরার সামনে ধরুন...' : 'Hold product inside frame...');
        }
    } catch (err) {
        if (err && err.name === 'AbortError') return;
        stripLiveErrorCount++;
        if (stripLiveErrorCount >= 2) {
            stripAutoScanPaused = true;
            stopAutoScanLoop();
            stripShowAllCatalog = false;
            setSheetState('error', { message: 'Could not reach scan server. Check connection or tap Upload Photo.' });
            return;
        }
        if (pillText) pillText.textContent = bn ? 'লাইভ স্ক্যান চলছে...' : 'Live camera scanning...';
    } finally {
        if (stripAbortController === myController) {
            stripIsScanning = false;
            if (!stripAutoScanPaused && stripStream) {
                scheduleNextAutoScan(900);
            }
        }
    }
}

function stopCameraStream() {
    stopAutoScanLoop();
    if (stripStream) {
        try {
            stripStream.getTracks().forEach((t) => t.stop());
        } catch (_) {}
        stripStream = null;
    }
    stripTorchOn = false;
    const video = document.getElementById('stripLiveVideo');
    if (video) {
        video.srcObject = null;
        video.style.display = 'none';
    }
    const pill = document.getElementById('stripLiveStatusPill');
    if (pill) pill.style.display = 'none';
    const torchBtn = document.getElementById('stripTorchBtn');
    if (torchBtn) torchBtn.style.display = 'none';
}

function getCameraErrorMessage(err) {
    const bn = isBn();
    const name = err && err.name ? err.name : '';
    const msg = String(err && err.message ? err.message : '').toLowerCase();
    if (name === 'NotAllowedError' || msg.includes('permission') || msg.includes('denied')) {
        return bn
            ? 'ক্যামেরার অনুমতি ব্লক করা আছে। ব্রাউজার সেটিংস থেকে ক্যামেরা Allow করে Retry চাপুন, অথবা ছবি তুলুন/আপলোড করুন।'
            : 'Camera permission is blocked. Allow camera access and tap Retry Camera, or take/upload a photo below.';
    }
    if (name === 'NotFoundError' || msg.includes('not found') || msg.includes('requested device')) {
        return bn
            ? 'এই ডিভাইসে কোনো ক্যামেরা পাওয়া যায়নি। নিচে থেকে ছবি বা স্ক্রিনশট আপলোড করুন।'
            : 'No camera detected on this device. Take or upload a photo/screenshot below.';
    }
    if (name === 'NotReadableError' || msg.includes('could not start')) {
        return bn
            ? 'অন্য কোনো অ্যাপ ক্যামেরা ব্যবহার করছে। সেটি বন্ধ করে Retry চাপুন।'
            : 'Camera is busy in another app or tab. Close it and tap Retry Camera.';
    }
    return bn
        ? 'লাইভ ক্যামেরা চালু করা যায়নি। Retry চাপুন অথবা সরাসরি ছবি তুলে/আপলোড করে স্ক্যান করুন।'
        : 'Could not start live camera in this view. Tap Retry Camera, or take/upload a photo below.';
}

async function acquireBestCameraStream() {
    const attempts = [];
    if (stripActiveDeviceId) {
        attempts.push({ video: { deviceId: { exact: stripActiveDeviceId } }, audio: false });
    }
    attempts.push({ video: { facingMode: { ideal: stripFacingMode }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
    attempts.push({ video: { facingMode: stripFacingMode }, audio: false });
    attempts.push({ video: true, audio: false });

    let lastErr = null;
    for (const constraints of attempts) {
        try {
            return await navigator.mediaDevices.getUserMedia(constraints);
        } catch (err) {
            lastErr = err;
            if (err && err.name === 'NotAllowedError') {
                // Don't retry repeatedly if permission itself is blocked
                throw err;
            }
        }
    }
    throw lastErr || new Error('Camera unavailable');
}

async function startLiveCamera() {
    const video = document.getElementById('stripLiveVideo');
    const capturedImg = document.getElementById('stripCapturedImg');
    const fallbackEl = document.getElementById('stripCameraFallback');
    const loadingEl = document.getElementById('stripCameraLoading');
    const captureBtn = document.getElementById('stripCaptureBtn');
    const retakeBtn = document.getElementById('stripRetakeBtn');
    const box = document.getElementById('stripDetectedBox');
    const beam = document.getElementById('stripScanBeam');
    const pill = document.getElementById('stripLiveStatusPill');
    const pillText = document.getElementById('stripLiveStatusText');
    const reasonEl = document.getElementById('stripFallbackReason');
    const reticle = document.querySelector('#stripScannerModal .strip-reticle-overlay');

    stripAutoScanPaused = false;
    stripLastBox2d = null;

    if (capturedImg) {
        capturedImg.style.display = 'none';
        capturedImg.removeAttribute('src');
    }
    if (box) box.style.display = 'none';
    if (beam) beam.style.display = 'none';
    if (pill) pill.style.display = 'none';
    if (retakeBtn) retakeBtn.style.display = 'none';
    if (fallbackEl) fallbackEl.style.display = 'none';
    if (reticle) reticle.style.display = 'none';
    if (loadingEl) loadingEl.style.display = 'flex';

    stopCameraStream();

    // Give any previously open barcode scanner track a brief moment to release the camera hardware
    await new Promise((r) => setTimeout(r, 120));

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (loadingEl) loadingEl.style.display = 'none';
        if (fallbackEl) fallbackEl.style.display = 'flex';
        if (reasonEl) reasonEl.textContent = getCameraErrorMessage({ name: 'NotFoundError' });
        if (captureBtn) captureBtn.style.display = 'none';
        return;
    }

    try {
        const stream = await acquireBestCameraStream();
        const modalCheck = document.getElementById('stripScannerModal');
        if (!modalCheck || modalCheck.style.display === 'none') {
            try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
            return;
        }
        stripStream = stream;

        if (video) {
            video.muted = true;
            video.playsInline = true;
            video.setAttribute('playsinline', '');
            video.setAttribute('webkit-playsinline', '');
            video.setAttribute('muted', '');
            video.srcObject = stream;
            video.style.display = 'block';
            await video.play().catch(() => {});
        }
        if (loadingEl) loadingEl.style.display = 'none';
        if (fallbackEl) fallbackEl.style.display = 'none';
        if (reticle) reticle.style.display = 'flex';
        // Show live sweeping green scan beam and status badge while camera is open!
        if (beam) beam.style.display = 'block';
        if (pill) pill.style.display = 'inline-flex';
        if (pillText) pillText.textContent = isBn() ? 'লাইভ স্ক্যান চলছে...' : 'Live camera scanning...';
        if (captureBtn) captureBtn.style.display = 'inline-flex';

        // Check torch & enumerate cameras
        try {
            const track = stream.getVideoTracks()[0];
            const caps = track && track.getCapabilities ? track.getCapabilities() : {};
            const torchBtn = document.getElementById('stripTorchBtn');
            if (torchBtn) torchBtn.style.display = caps.torch ? 'inline-flex' : 'none';

            if (navigator.mediaDevices.enumerateDevices) {
                const devs = await navigator.mediaDevices.enumerateDevices();
                stripCameraDevices = devs.filter((d) => d.kind === 'videoinput');
                const switchBtn = document.getElementById('stripSwitchCamBtn');
                if (switchBtn) switchBtn.style.display = stripCameraDevices.length > 1 ? 'inline-flex' : 'none';
            }
        } catch (_) {}

        // Start automatic live frame scanning promptly after camera opens
        scheduleNextAutoScan(600);
    } catch (err) {
        if (loadingEl) loadingEl.style.display = 'none';
        if (fallbackEl) fallbackEl.style.display = 'flex';
        if (reasonEl) reasonEl.textContent = getCameraErrorMessage(err);
        if (reticle) reticle.style.display = 'none';
        if (beam) beam.style.display = 'none';
        if (pill) pill.style.display = 'none';
        if (captureBtn) captureBtn.style.display = 'none';
    }
}

function compressImageToJpeg(sourceEl, maxDim = 1280, quality = 0.86) {
    const srcW = sourceEl.videoWidth || sourceEl.naturalWidth || 0;
    const srcH = sourceEl.videoHeight || sourceEl.naturalHeight || 0;
    if (!srcW || !srcH) return null;

    let dstW = srcW;
    let dstH = srcH;
    if (srcW > maxDim || srcH > maxDim) {
        const scale = maxDim / Math.max(srcW, srcH);
        dstW = Math.round(srcW * scale);
        dstH = Math.round(srcH * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.drawImage(sourceEl, 0, 0, dstW, dstH);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.split(',')[1] || '';
    return { dataUrl, base64, mimeType: 'image/jpeg' };
}

async function analyzeCapturedImage(dataUrl, base64, mimeType) {
    if (!base64 || stripIsScanning) return;
    stopAutoScanLoop();

    if (stripAbortController) {
        try { stripAbortController.abort(); } catch (_) {}
    }
    stripAbortController = new AbortController();

    stripIsScanning = true;
    stripCurrentMatches = [];
    stripShowAllCatalog = false;
    stripFilterText = '';
    stripLastBox2d = null;
    const filterInp = document.getElementById('stripFilterInput');
    if (filterInp) filterInp.value = '';

    const video = document.getElementById('stripLiveVideo');
    const capturedImg = document.getElementById('stripCapturedImg');
    const fallbackEl = document.getElementById('stripCameraFallback');
    const captureBtn = document.getElementById('stripCaptureBtn');
    const retakeBtn = document.getElementById('stripRetakeBtn');
    const box = document.getElementById('stripDetectedBox');
    const beam = document.getElementById('stripScanBeam');

    const reticle = document.querySelector('#stripScannerModal .strip-reticle-overlay');
    if (video) video.style.display = 'none';
    if (fallbackEl) fallbackEl.style.display = 'none';
    if (reticle) reticle.style.display = 'flex';
    if (captureBtn) captureBtn.style.display = 'none';
    if (retakeBtn) retakeBtn.style.display = 'inline-flex';
    if (box) box.style.display = 'none';
    if (beam) beam.style.display = 'block';

    if (capturedImg) {
        capturedImg.src = dataUrl;
        capturedImg.style.display = 'block';
    }

    // Reuse preloaded catalog for fast scanning
    if (!stripCatalogCache.length) {
        stripCatalogCache = await loadCatalogForTarget(stripTarget);
    }
    setSheetState('scanning');

    try {
        // Send compact catalog summary (up to 400 items) for fast matching
        const catalogPayload = stripCatalogCache.slice(0, 400).map((p) => ({
            id: p.id,
            name: p.name,
            brand: p.brand,
        }));

        const data = await scanImageWithBestEngine(
            dataUrl,
            base64,
            mimeType,
            catalogPayload,
            stripAbortController.signal,
            false
        );

        if (beam) beam.style.display = 'none';

        if (!data || !data.success) {
            playFeedbackChime(false);
            stripShowAllCatalog = false;
            setSheetState('error', { message: (data && data.error) || 'Unable to scan image. Please try again.' });
            return;
        }

        stripDetectedMeta = {
            detectedText: stripApostrophes(data.detectedText || ''),
            detectedBengali: stripApostrophes(data.detectedBengali || ''),
            batchNo: data.batchNo || '',
            mfgDate: data.mfgDate || '',
            expiryDate: data.expiryDate || '',
            mrpPrice: parseFloat(data.mrpPrice) || 0,
            keywords: Array.isArray(data.keywords) ? data.keywords.map(stripApostrophes).filter(Boolean) : [],
            allText: '',
        };
        stripLastBox2d = Array.isArray(data.box2d) && data.box2d.length === 4 ? data.box2d : null;

        // Draw glowing green box over detected text line
        requestAnimationFrame(() => {
            if (capturedImg && capturedImg.complete) {
                positionDetectedHighlightBox();
            } else if (capturedImg) {
                capturedImg.onload = () => positionDetectedHighlightBox();
            }
        });

        stripCurrentMatches = buildCombinedMatches(stripCatalogCache, data.matches || [], stripDetectedMeta);
    } catch (err) {
        if (beam) beam.style.display = 'none';
        if (err && err.name === 'AbortError') return;
        playFeedbackChime(false);
        stripShowAllCatalog = false;
        setSheetState('error', { message: 'Network error while scanning. Please check your connection and retry.' });
        return;
    } finally {
        stripIsScanning = false;
    }

    const bn = isBn();
    const displayName = (bn && stripDetectedMeta.detectedBengali)
        ? stripDetectedMeta.detectedBengali
        : (stripDetectedMeta.detectedText || stripDetectedMeta.detectedBengali || '');

    if (stripCurrentMatches.length > 0) {
        playFeedbackChime(true);
        setSheetState('found', { displayName: displayName || stripCurrentMatches[0].product.name });
    } else {
        playFeedbackChime(false);
        stripShowAllCatalog = false;
        setSheetState('nomatch', { displayName });
    }
}

function handleImageFile(file) {
    if (!file || !file.type || !file.type.startsWith('image/')) {
        setSheetState('error', { message: isBn() ? 'দয়া করে একটি বৈধ ছবি নির্বাচন করুন।' : 'Please select a valid image file.' });
        return;
    }
    const reader = new FileReader();
    reader.onload = () => {
        const img = new Image();
        img.onload = () => {
            const compressed = compressImageToJpeg(img, 768, 0.72);
            if (!compressed || !compressed.base64) {
                setSheetState('error', { message: 'Could not process the selected image.' });
                return;
            }
            stopCameraStream();
            analyzeCapturedImage(compressed.dataUrl, compressed.base64, compressed.mimeType);
        };
        img.onerror = () => {
            setSheetState('error', { message: 'Could not load image. Please try another file.' });
        };
        img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
}

function showInlineSelectedToast(text) {
    const toast = document.getElementById('stripAddedToast');
    if (!toast) return;
    toast.innerHTML = `<i class="fas fa-check-circle"></i> <span>${escapeHtml(text)}</span>`;
    toast.style.display = 'inline-flex';
    setTimeout(() => {
        if (toast) toast.style.display = 'none';
    }, 1800);
}

/* ========================================================
   PUBLIC GLOBAL API
   ======================================================== */

window.openStripScanner = async function(target = 'qs') {
    stripTarget = target === 'qp' ? 'qp' : 'qs';

    // Safely close inline barcode panel if it happens to be open (without modifying barcode code)
    if (stripTarget === 'qs' && typeof window.closeQsBarcodeScanner === 'function') {
        try { window.closeQsBarcodeScanner(); } catch (_) {}
    } else if (stripTarget === 'qp' && typeof window.closeQpBarcodeScanner === 'function') {
        try { window.closeQpBarcodeScanner(); } catch (_) {}
    }

    const modal = document.getElementById('stripScannerModal');
    if (!modal) return;
    if (modal.parentNode !== document.body) {
        document.body.appendChild(modal);
    }
    modal.style.setProperty('z-index', '20000000', 'important');
    modal.style.setProperty('display', 'flex', 'important');
    document.body.classList.add('strip-modal-open');

    stripCurrentMatches = [];
    stripShowAllCatalog = false;
    stripFilterText = '';
    stripDetectedMeta = { detectedText: '', detectedBengali: '', batchNo: '', mfgDate: '', expiryDate: '', mrpPrice: 0, keywords: [], allText: '' };
    stripLastBox2d = null;
    stripLiveErrorCount = 0;

    updateModalLanguageLabels();
    setSheetState('idle');

    // Preload catalog in parallel with camera startup
    loadCatalogForTarget(stripTarget).then((list) => {
        stripCatalogCache = list;
    });

    await startLiveCamera();

    if (!pasteListenerBound) {
        pasteListenerBound = true;
        document.addEventListener('paste', (e) => {
            const m = document.getElementById('stripScannerModal');
            if (!m || m.style.display === 'none') return;
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (const item of items) {
                if (item.type && item.type.startsWith('image/')) {
                    const blob = item.getAsFile();
                    if (blob) {
                        e.preventDefault();
                        handleImageFile(blob);
                        break;
                    }
                }
            }
        });
        window.addEventListener('resize', () => {
            const m = document.getElementById('stripScannerModal');
            if (m && m.style.display !== 'none' && stripLastBox2d) {
                positionDetectedHighlightBox();
            }
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const m = document.getElementById('stripScannerModal');
                if (m && m.style.display !== 'none') {
                    window.closeStripScanner();
                }
            }
        });
    }
};

window.closeStripScanner = function() {
    if (stripAbortController) {
        try { stripAbortController.abort(); } catch (_) {}
        stripAbortController = null;
    }
    stripIsScanning = false;
    stopCameraStream();
    const modal = document.getElementById('stripScannerModal');
    if (modal) modal.style.setProperty('display', 'none', 'important');
    document.body.classList.remove('strip-modal-open');
};

window.retryStripCamera = async function() {
    stripAutoScanPaused = false;
    setSheetState('idle');
    await startLiveCamera();
};

window.captureAndScanStrip = function() {
    const video = document.getElementById('stripLiveVideo');
    if (!video || !stripStream || !video.videoWidth) {
        // Trigger file upload fallback if camera isn't live
        const inp = document.getElementById('stripFileInput');
        if (inp) inp.click();
        return;
    }
    const compressed = compressImageToJpeg(video, 768, 0.72);
    if (!compressed || !compressed.base64) {
        setSheetState('error', { message: 'Could not capture frame. Please try again.' });
        return;
    }
    stopAutoScanLoop();
    stopCameraStream();
    stripIsScanning = false;
    analyzeCapturedImage(compressed.dataUrl, compressed.base64, compressed.mimeType);
};

window.retakeStripScan = async function() {
    stopAutoScanLoop();
    if (stripAbortController) {
        try { stripAbortController.abort(); } catch (_) {}
    }
    stripIsScanning = false;
    stripAutoScanPaused = false;
    stripLiveErrorCount = 0;
    stripCurrentMatches = [];
    stripShowAllCatalog = false;
    stripFilterText = '';
    setSheetState('idle');
    await startLiveCamera();
};

window.handleStripFileUpload = function(inputEl) {
    const file = inputEl && inputEl.files && inputEl.files[0];
    if (file) {
        handleImageFile(file);
    }
    if (inputEl) inputEl.value = '';
};

window.handleStripViewportDrop = function(event) {
    event.preventDefault();
    const wrap = document.getElementById('stripViewportWrap');
    if (wrap) wrap.classList.remove('drag-over');
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) handleImageFile(file);
};

window.handleStripViewportDragOver = function(event) {
    event.preventDefault();
    const wrap = document.getElementById('stripViewportWrap');
    if (wrap) wrap.classList.add('drag-over');
};

window.handleStripViewportDragLeave = function() {
    const wrap = document.getElementById('stripViewportWrap');
    if (wrap) wrap.classList.remove('drag-over');
};

window.switchStripCamera = async function() {
    if (stripCameraDevices.length > 1) {
        const curIdx = stripCameraDevices.findIndex((d) => d.deviceId === stripActiveDeviceId);
        const nextIdx = (curIdx + 1) % stripCameraDevices.length;
        stripActiveDeviceId = stripCameraDevices[nextIdx].deviceId;
    } else {
        stripFacingMode = stripFacingMode === 'environment' ? 'user' : 'environment';
    }
    await startLiveCamera();
};

window.toggleStripTorch = async function() {
    if (!stripStream) return;
    try {
        const track = stripStream.getVideoTracks()[0];
        if (!track || !track.applyConstraints) return;
        stripTorchOn = !stripTorchOn;
        await track.applyConstraints({ advanced: [{ torch: stripTorchOn }] });
        const icon = document.getElementById('stripTorchIcon');
        if (icon) icon.className = stripTorchOn ? 'fas fa-lightbulb' : 'far fa-lightbulb';
    } catch (_) {}
};

window.toggleStripMultiScan = function() {
    stripMultiScan = !stripMultiScan;
    const btn = document.getElementById('stripMultiScanBtn');
    if (btn) btn.classList.toggle('active', stripMultiScan);
};

window.filterStripScanList = function(val) {
    stripFilterText = String(val || '');
    const inp = document.getElementById('stripFilterInput');
    if (inp && inp.value !== stripFilterText) inp.value = stripFilterText;
    renderProductSelectionList();
};

window.toggleStripShowAllCatalog = function() {
    stripShowAllCatalog = !stripShowAllCatalog;
    renderProductSelectionList();
};

window.selectStripScannedProduct = function(productId, batchNo) {
    const prod = stripCatalogCache.find((p) => p.id === productId && (!batchNo || p.batch === batchNo))
        || stripCatalogCache.find((p) => p.id === productId);
    if (!prod) return;

    playFeedbackChime(true);

    if (stripTarget === 'qp') {
        if (typeof window.qp_selectProduct === 'function') {
            const scannedMeta = {
                batchNo: stripDetectedMeta.batchNo || '',
                expiryDate: stripDetectedMeta.expiryDate || '',
                mrpPrice: parseFloat(stripDetectedMeta.mrpPrice) || 0,
            };
            window.qp_selectProduct(prod.id, scannedMeta);
        }
        const tip = document.getElementById('qp_barcode_tip');
        if (tip) {
            const extra = stripDetectedMeta.batchNo ? ` (Batch: ${stripDetectedMeta.batchNo})` : '';
            tip.textContent = `✓ Added: ${prod.name}${extra}`;
            tip.style.color = '#10b981';
            setTimeout(() => { if (tip) tip.textContent = ''; }, 3500);
        }
    } else {
        if (typeof window.addQuickCartItem === 'function') {
            window.addQuickCartItem(
                prod.id,
                prod.name,
                prod.batch || 'BT-STOCK',
                prod.price,
                prod.upc || 1,
                prod.stock || 0
            );
        }
    }

    const msg = isBn() ? `যোগ হয়েছে: ${prod.name}` : `Added: ${prod.name}`;
    showInlineSelectedToast(msg);

    if (stripMultiScan) {
        setTimeout(() => {
            window.retakeStripScan();
        }, 450);
    } else {
        setTimeout(() => {
            window.closeStripScanner();
        }, 280);
    }
};
