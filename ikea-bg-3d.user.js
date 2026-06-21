// ==UserScript==
// @name         IKEA 3D Model Downloader BG
// @namespace    http://tampermonkey.net/
// @version      3.4.4
// @description  Adds a download button for 3D models on IKEA product pages. On ikea.bg (a franchise platform with no 3D models of its own), it downloads the model directly by resolving the article number against ikea.com / web-api.ikea.com — no second tab needed — and converts it to a Sweet Home 3D-ready .dae (Collada) zip in the browser.
// @match        https://*.ikea.com/*/p/*
// @match        https://*.ikea.com/*/*/p/*
// @match        https://*.ikea.bg/products/*
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @connect      www.ikea.com
// @connect      web-api.ikea.com
// @connect      ikea.com
// @connect      www.gstatic.com
// three.js's global (non-module) examples/js scripts were REMOVED in r148 and are
// not in the npm package, so we pin core to r137 (npm) and pull the matching
// GLTFLoader/DRACOLoader/ColladaExporter from the GitHub r137 tag (jsdelivr /gh),
// which is the last era that ships them as globals attaching to window.THREE.
// @require      https://cdn.jsdelivr.net/npm/three@0.137.0/build/three.min.js
// @require      https://cdn.jsdelivr.net/gh/mrdoob/three.js@r137/examples/js/loaders/GLTFLoader.js
// @require      https://cdn.jsdelivr.net/gh/mrdoob/three.js@r137/examples/js/loaders/DRACOLoader.js
// @require      https://cdn.jsdelivr.net/gh/mrdoob/three.js@r137/examples/js/exporters/ColladaExporter.js
// @require      https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js
// ==/UserScript==

(function () {
    'use strict';

    // ============================================================
    // CONFIG
    // ikea.bg products carry global IKEA article numbers, but ikea.bg
    // has no 3D assets of its own. The model file is the same globally;
    // the only thing that varies by market is whether the article is
    // listed/provisioned there. So the .bg downloader resolves the model
    // against a real ikea.com market. Pick the market most likely to
    // carry the items you look up (by assortment, not language — lookups
    // are by number and the GLB is identical across markets).
    // Examples: 'de/de' (large EU range), 'us/en', 'gb/en', 'at/de', 'se/sv'
    // NOTE: must be a genuine ikea.com market. Bulgaria is franchise-only
    // (ikea.bg), so 'bg/bg' does NOT exist on ikea.com — don't use it here.
    // ============================================================
    const IKEA_COM_LOCALE = 'de/de';

    // Some products are carried in other ikea.com markets but not in IKEA_COM_LOCALE,
    // even though the 3D model FILE is global. (Verified: e.g. article 70238541 has
    // no model page on de/de but does on gb/en, while 79562238 is de/de-only.) So we
    // look a model up across a few markets, the configured one first, and stop at the
    // first hit. More markets = better coverage but more requests for items that have
    // no model anywhere. On a 100-article test, coverage of all obtainable models was:
    // de/de alone 58%, +gb/en+se/sv 74%, +fr/fr 76% (the rest are genuinely model-less
    // in every market). Trim to just [IKEA_COM_LOCALE] for the lightest lookups.
    const IKEA_COM_MARKETS = [IKEA_COM_LOCALE, 'gb/en', 'se/sv', 'fr/fr'];

    // Only show the download button when a 3D model actually exists. This pre-checks
    // each product, costing at least one network request per item — cheap on a single
    // product page, but more background traffic on listing pages (one check per card
    // as it scrolls into view). Set to false to always show the button (it then just
    // reports "no model" when clicked, with no pre-check traffic).
    const HIDE_IF_NO_MODEL = true;

    // On ikea.bg run only the direct downloader; the .com page hooks
    // (fetch/XHR patching, model-viewer detection) don't apply there.
    if (/(^|\.)ikea\.bg$/i.test(location.hostname)) {
        runBg();
        return;
    }

    // ============================================================
    // ORIGINAL ikea.com DOWNLOADER
    // Globals are patched on the PAGE window (unsafeWindow) so the hooks
    // keep working even though @grant now puts us in a sandbox.
    // ============================================================
    const PAGE = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;

    PAGE.mUrls = [];
    let manualMode = false;

    const oF = PAGE.fetch;
    PAGE.fetch = function () {
        const u = arguments[0]?.toString(); if (u && (u.includes('.glb') || u.includes('glb_draco'))) PAGE.mUrls.push(u);
        return oF.apply(this, arguments);
    };
    const oX = PAGE.XMLHttpRequest.prototype.open;
    PAGE.XMLHttpRequest.prototype.open = function () {
        const u = arguments[1]?.toString(); if (u && (u.includes('.glb') || u.includes('glb_draco'))) PAGE.mUrls.push(u);
        return oX.apply(this, arguments);
    };
    if (PAGE.PerformanceObserver) {
        try {
            const o = new PAGE.PerformanceObserver((l) => {
                l.getEntries().forEach((e) => {
                    if (e.name && (e.name.includes('.glb') || e.name.includes('glb_draco'))) PAGE.mUrls.push(e.name);
                });
            });
            o.observe({ entryTypes: ['resource'] });
        } catch (e) { }
    }
    document.addEventListener('keydown', function (e) {
        if (e.ctrlKey && e.altKey && (e.key === 'd' || e.key === 'D')) {
            e.preventDefault();
            startManualMode();
        }
    });
    function startManualMode() {
        if (manualMode) return;
        manualMode = true;
        const overlay = document.createElement('div');
        overlay.id = 'ikea-dl-overlay';
        overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);z-index:999998;pointer-events:none;';
        const msg = document.createElement('div');
        msg.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#0058a3;color:white;padding:16px 24px;border-radius:8px;z-index:999999;font-family:sans-serif;font-size:16px;text-align:center;box-shadow:0 4px 12px rgba(0,0,0,0.3);';
        msg.innerHTML = '<strong>Click on the "View in 3D" button</strong><br><small>Press Escape to cancel</small>';
        document.body.appendChild(overlay);
        document.body.appendChild(msg);
        function cancelManual(e) {
            if (e.key === 'Escape') {
                cleanup();
            }
        }
        document.addEventListener('keydown', cancelManual);
        function handleClick(e) {
            const btn = e.target.closest('button');
            if (btn) {
                e.preventDefault();
                e.stopPropagation();
                cleanup();
                setupDownloadButton(btn);
                setTimeout(() => {
                    btn.click();
                    tFR();
                }, 100);
            }
        }

        document.addEventListener('click', handleClick, true);

        function cleanup() {
            manualMode = false;
            document.removeEventListener('keydown', cancelManual);
            document.removeEventListener('click', handleClick, true);
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            if (msg.parentNode) msg.parentNode.removeChild(msg);
        }
    }

    function setupDownloadButton(vBtn) {
        if (document.getElementById('i-m-d-btn')) return;
        let p = 'pip';
        if (vBtn.classList.contains('pipf-xr-button') || document.querySelector('[class*="pipf-"]')) {
            p = 'pipf';
        }

        const dBtn = document.createElement('button');
        dBtn.id = 'i-m-d-btn';
        dBtn.className = vBtn.className;
        dBtn.type = 'button';
        dBtn.style.marginLeft = '10px';

        const bIn = document.createElement('span');
        bIn.className = `${p}-typography-label-s ${p}-btn__inner`;

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '24');
        svg.setAttribute('height', '24');
        svg.setAttribute('aria-hidden', 'true');
        svg.classList.add(`${p}-svg-icon`, `${p}-btn__icon`);

        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z');
        svg.appendChild(path);

        const lbl = document.createElement('span');
        lbl.className = `${p}-btn__label`;
        lbl.textContent = gTxt();

        bIn.appendChild(svg);
        bIn.appendChild(lbl);
        dBtn.appendChild(bIn);

        dBtn.addEventListener('click', function () { hDl(vBtn); });
        vBtn.parentNode.insertBefore(dBtn, vBtn.nextSibling);
    }

    function rdy() {
        sBtn(); let cUrl = location.href;
        new MutationObserver(() => {
            if (location.href !== cUrl) {
                cUrl = location.href; PAGE.mUrls = []; sBtn();
            }
        }).observe(document, { subtree: true, childList: true });
        const mObs = new MutationObserver((ms) => {
            for (const m of ms) {
                if (m.addedNodes) {
                    for (const n of m.addedNodes) {
                        if (n.nodeType === 1 && n.querySelector) {
                            const vs = n.querySelectorAll('model-viewer'); if (n.nodeName === 'MODEL-VIEWER') cMv(n);
                            for (const v of vs) cMv(v);
                        }
                    }
                }
            }
        });
        mObs.observe(document.body, { childList: true, subtree: true });
    }

    function cMv(v) {
        const s = v.getAttribute('src'); if (s && (s.includes('.glb') || s.includes('glb_draco'))) PAGE.mUrls.push(s);
        const vObs = new MutationObserver((ms) => {
            for (const m of ms) {
                if (m.attributeName === 'src') {
                    const ns = v.getAttribute('src'); if (ns && (ns.includes('.glb') || ns.includes('glb_draco'))) PAGE.mUrls.push(ns);
                }
            }
        });
        vObs.observe(v, { attributes: true });
    }

    let rC = 0; const mR = 15;

    function findViewIn3DButton() {
        let vBtn = document.querySelector('.pipf-xr-button, .pip-xr-button');
        if (vBtn) return vBtn;
        const paths = document.querySelectorAll('button svg path');
        for (const path of paths) {
            const d = path.getAttribute('d');
            if (d && d.includes('M11 16.9766') && d.includes('3.5146-3.864')) {
                return path.closest('button');
            }
        }

        return null;
    }

    function sBtn() {
        const vBtn = findViewIn3DButton();
        if (!vBtn) { rC++; if (rC < mR) setTimeout(sBtn, 1000); return; }
        rC = 0;
        setupDownloadButton(vBtn);
    }

    function gTxt() {
        const cUrl = window.location.href; const t = {
            'fi/fi': 'Lataa 3D', 'se/sv': 'Ladda ned 3D', 'fr/fr': 'Télécharger 3D', 'es/es': 'Descargar 3D',
            'it/it': 'Scarica 3D', 'no/no': 'Last ned 3D', 'pl/pl': 'Pobierz 3D', 'pt/pt': 'Transferir 3D',
            'jp/ja': '3Dをダウンロード', 'kr/ko': '3D 다운로드', 'cn/zh': '下载3D模型', 'ae/ar': 'تنزيل ثلاثي الأبعاد',
        };
        for (const [k, v] of Object.entries(t)) { if (cUrl.includes(`ikea.com/${k}/`)) return v; }
        return 'Download 3D';
    }

    function hDl(tBtn) {
        if (PAGE.mUrls.length > 0) { dl(PAGE.mUrls[PAGE.mUrls.length - 1]); return; }
        const mvs = document.querySelectorAll('model-viewer');
        for (const v of mvs) {
            const s = v.getAttribute('src'); if (s && (s.includes('.glb') || s.includes('glb_draco'))) { dl(s); return; }
        }
        tBtn.click(); tFR();
    }

    function tFR() {
        let a = 0; const cI = setInterval(() => {
            a++;
            if (PAGE.mUrls.length > 0) { clearInterval(cI); dl(PAGE.mUrls[PAGE.mUrls.length - 1]); return; }
            const mvs = document.querySelectorAll('model-viewer');
            for (const v of mvs) {
                const s = v.getAttribute('src'); if (s && (s.includes('.glb') || s.includes('glb_draco'))) {
                    clearInterval(cI); dl(s); return;
                }
            }
            cIf(); if (a >= 30) { clearInterval(cI); alert('Error downloading model. Please refresh and try again.'); }
        }, 500);
    }

    function cIf() {
        const ifs = document.querySelectorAll('iframe'); for (let i of ifs) {
            try {
                if (i.contentDocument) {
                    const ms = i.contentDocument.querySelectorAll('model-viewer, a-entity[gltf-model]');
                    for (let e of ms) {
                        const s = e.getAttribute('src') || e.getAttribute('gltf-model');
                        if (s && (s.includes('.glb') || s.includes('glb_draco'))) PAGE.mUrls.push(s);
                    }
                }
            } catch (e) { }
        }
    }

    function dl(mUrl) {
        fetch(mUrl).then(r => r.blob()).then(b => {
            const mB = new Blob([b], { type: 'application/octet-stream' });
            const dL = document.createElement('a'); dL.href = window.URL.createObjectURL(mB);
            const tEl = document.querySelector('title'); let pN = 'ikea_product', pV = '';
            if (tEl) {
                const t = tEl.textContent.trim(); const tP = t.split(' - IKEA')[0].split(',');
                pN = tP[0].trim(); if (tP.length > 1) pV = tP[1].trim();
            }
            let pId = ''; const iM = mUrl.match(/\/(\d+)_/) || mUrl.match(/\/(\d+)\//); if (iM?.[1]) pId = iM[1];
            let fn = pN; if (pV) fn += ' - ' + pV; if (pId) fn += ' (' + pId + ')';
            dL.download = fn.replace(/[<>:"\/\\|?*]/g, '') + '.glb';
            document.body.appendChild(dL); dL.click(); document.body.removeChild(dL);
        }).catch(e => { alert('Error downloading model: ' + e.message); });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', rdy); else rdy();

    // ============================================================
    // ikea.bg DIRECT DOWNLOADER + DAE CONVERTER
    // ikea.bg product URLs look like: /products/<slug>/<8-digit-article>/
    // The article number is a global IKEA id. We resolve the model from
    // ikea.com (CORS is bypassed via GM_xmlhttpRequest) by reading the
    // "3DModel" JSON-LD contentUrl from the product page HTML at
    // GET ikea.com/<market>/p/-s<art>/ (and /-<art>/), trying each market in
    // IKEA_COM_MARKETS until one has it — a product can be 3D in one market but
    // not another. This is the same simple+draco.glb the .com downloader grabs.
    // If no market has a model, the button is hidden (HIDE_IF_NO_MODEL) or, if
    // shown, reports "no model" on click — no redirect.
    //
    // The .glb is then converted IN THE BROWSER to a Collada (.dae) zip
    // that Sweet Home 3D imports directly (Furniture -> Import furniture):
    //   - GLTFLoader + DRACOLoader (IKEA models are Draco-compressed) decode
    //     the .glb; ColladaExporter writes the .dae + textures; fflate.zipSync
    //     bundles them. All libs come from the @require CDN URLs above.
    //   - If conversion fails (e.g. the page's CSP blocks the Draco worker or
    //     the decoder CDN), we save the raw .glb instead so you keep the file.
    // NOTE: Collada keeps the model in METRES; Sweet Home 3D's import wizard
    // lets you set the real cm dimensions, so fix the size there if needed.
    // ============================================================
    function runBg() {
        const SCRIPT_VERSION = '3.4.4'; // logged on every conversion so you can confirm what's actually running
        const COM = (typeof IKEA_COM_LOCALE === 'string' && IKEA_COM_LOCALE) ? IKEA_COM_LOCALE : 'de/de';

        function articleNo() {
            const m = location.pathname.match(/(\d{6,8})\/?$/);
            return m ? m[1] : null;
        }

        function gmGet(url, responseType) {
            return new Promise((resolve, reject) => {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url,
                    responseType: responseType || undefined,
                    timeout: 30000,
                    onload: r => resolve(r),
                    onerror: () => reject(new Error('network error for ' + url)),
                    ontimeout: () => reject(new Error('timeout for ' + url)),
                });
            });
        }

        // Reject if a promise doesn't settle in time, so the conversion can never
        // hang the button forever (it falls back to saving the raw .glb instead).
        function withTimeout(promise, ms, label) {
            let timer;
            const timeout = new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error((label || 'operation') + ' timed out after ' + Math.round(ms / 1000) + 's')), ms);
            });
            return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
        }

        const MARKETS = (() => {
            const base = (typeof IKEA_COM_MARKETS !== 'undefined' && IKEA_COM_MARKETS.length) ? IKEA_COM_MARKETS : [COM];
            return [...new Set(base.filter(Boolean))];
        })();
        const modelCache = new Map(); // art -> {url, quality} | null  (avoids duplicate lookups)

        // High-quality PIP glb from a market's product page JSON-LD, or null.
        // ikea.com product ids are "s"+digits for combinations (SPR) or just digits
        // for single articles (ART); ikea.bg gives only the digits, so try both.
        // The slug-less URL redirects to the canonical page.
        async function tryHighQuality(market, art) {
            for (const id of [`s${art}`, `${art}`]) {
                try {
                    const r = await gmGet(`https://www.ikea.com/${market}/p/-${id}/`);
                    if (r.status >= 200 && r.status < 300 && r.responseText) {
                        const m = r.responseText.match(/"@type":"3DModel"[\s\S]{0,600}?contentUrl":"([^"]+\.glb[^"]*)"/);
                        if (m) return m[1].replace(/\\u002F/gi, '/');
                    }
                } catch (e) { /* try next id */ }
            }
            return null;
        }

        // Resolve a real, downloadable model URL for an article across markets.
        // Returns {url} (high-quality PIP glb) or null if no listed market has one.
        // A 100-article test covered 80/108 across these markets — 95% of every
        // model that exists on ikea.com at all (the rest are genuinely model-less).
        // The rotera "mini" AR model was dropped: it needs a product-page referer
        // and 401s cross-origin, so it rescued 0/108 — pure wasted requests.
        async function resolveModel(art) {
            if (modelCache.has(art)) return modelCache.get(art);
            let found = null;
            for (const mk of MARKETS) {
                const url = await tryHighQuality(mk, art);
                if (url) { found = { url }; break; }
            }
            modelCache.set(art, found);
            return found;
        }

        function productName() {
            const t = (document.title || '').trim();
            // ikea.bg titles look like "POÄNG кресло ... | IKEA" or "... - IKEA".
            let n = t.split(/\s[|–—-]\s*IKEA/i)[0].trim();
            return n || 'ikea_product';
        }

        function saveBlob(blob, filename) {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 4000);
        }

        // Decode a (possibly Draco-compressed) .glb ArrayBuffer into a THREE scene.
        function glbToScene(buffer) {
            return new Promise((resolve, reject) => {
                if (typeof THREE === 'undefined' || !THREE.GLTFLoader) {
                    reject(new Error('three.js not loaded (check @require)'));
                    return;
                }
                const loader = new THREE.GLTFLoader();
                if (THREE.DRACOLoader) {
                    const draco = new THREE.DRACOLoader();
                    // IKEA's PIP models are Draco-compressed; DRACOLoader fetches the
                    // decoder from gstatic and runs it in a Worker. We use this native
                    // path (proven working) rather than routing the fetch through
                    // GM_xmlhttpRequest — that override fed the worker bad data and hung.
                    // If a page's CSP blocks the gstatic fetch it errors fast (-> .glb).
                    draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
                    draco.setDecoderConfig({ type: 'wasm' });
                    loader.setDRACOLoader(draco);
                }
                loader.parse(
                    buffer, '',
                    (gltf) => resolve(gltf.scene || (gltf.scenes && gltf.scenes[0])),
                    (err) => reject(err instanceof Error ? err : new Error('GLTF parse failed: ' + (err && err.message || err)))
                );
            });
        }

        // Collada export is SYNCHRONOUS: parse() returns {data, textures} directly.
        // (It also fires the callback via requestAnimationFrame, which never runs in a
        // backgrounded tab — that caused the old 60s "export" hang — so we ignore it.)
        function sceneToCollada(scene) {
            return new THREE.ColladaExporter().parse(scene, undefined, { textureDirectory: 'textures' });
        }

        // Bundle the Collada result (.dae + textures) into a single zip Blob.
        // Uses fflate.zipSync, which is fully SYNCHRONOUS (no setTimeout). JSZip's
        // async generator schedules work via setTimeout, which the browser throttles
        // to ~1/second whenever the tab isn't focused (e.g. DevTools focused), so a
        // tiny model's zip could blow past 60s. STORE (level 0) = fast and lossless.
        function colladaToZip(result) {
            const files = { 'model.dae': fflate.strToU8(result.data) };
            (result.textures || []).forEach((t, i) => {
                const path = (t.directory || '') + (t.name || ('tex' + i)) + '.' + (t.ext || 'png');
                files[path] = (t.data instanceof Uint8Array) ? t.data : new Uint8Array(t.data);
            });
            const zipped = fflate.zipSync(files, { level: 0 });
            return new Blob([zipped], { type: 'application/zip' });
        }

        // ---- button UI (styled like ikea.bg's own heart button) ----
        const ICONS = {
            download: '<path fill="currentColor" d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>',
            spinner: '<path fill="currentColor" d="M12 2a10 10 0 1 0 10 10h-2a8 8 0 1 1-8-8z"/>',
            check: '<path fill="currentColor" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/>',
            warn: '<path fill="currentColor" d="M12 2 1 21h22L12 2zm1 15h-2v-2h2v2zm0-4h-2V8h2v5z"/>',
        };
        function iconSpan(name, spin) {
            return `<span class="btn__inner"><svg viewBox="0 0 24 24" width="22" height="22" class="svg-icon btn_icon${spin ? ' ikea3d-spin' : ''}" aria-hidden="true">${ICONS[name]}</svg></span>`;
        }
        function resetLater(btn) {
            clearTimeout(btn._t);
            btn._t = setTimeout(() => {
                btn.classList.remove('is-done', 'is-error');
                btn.innerHTML = btn._orig;
                btn.style.pointerEvents = '';
                btn.title = btn._title;
            }, 4500);
        }
        function setBtnState(btn, state, msg) {
            if (msg) btn.title = msg;
            if (state === 'loading') {
                btn.classList.add('is-busy');
                btn.style.pointerEvents = 'none';
                btn.innerHTML = iconSpan('spinner', true);
            } else if (state === 'done') {
                btn.classList.remove('is-busy'); btn.classList.add('is-done');
                btn.innerHTML = iconSpan('check');
                resetLater(btn);
            } else if (state === 'error') {
                btn.classList.remove('is-busy'); btn.classList.add('is-error');
                btn.innerHTML = iconSpan('warn');
                resetLater(btn);
            }
        }

        async function downloadFor(art, btn, nameHint) {
            if (btn.classList.contains('is-busy')) return;
            setBtnState(btn, 'loading', 'Изтегляне…'); // "Downloading…"

            try {
                const model = await resolveModel(art);
                if (!model) { setBtnState(btn, 'error', 'Няма наличен 3D модел'); return; } // "No 3D model available"

                const r = await gmGet(model.url, 'arraybuffer');
                if (r.status < 200 || r.status >= 300 || !r.response || r.response.byteLength < 100) {
                    setBtnState(btn, 'error', 'Няма наличен 3D модел');
                    return;
                }
                const buffer = r.response;

                let base = `${(nameHint || productName())} (${art})`;
                base = base.replace(/[<>:"\/\\|?*]/g, '').trim();

                // Try GLB -> DAE conversion; if anything fails, save the raw .glb.
                try {
                    setBtnState(btn, 'loading', 'Конвертиране…'); // "Converting…"
                    console.log(`[IKEA 3D] v${SCRIPT_VERSION} converting ${art}…`);
                    const t0 = Date.now();
                    const scene = await withTimeout(glbToScene(buffer.slice(0)), 60000, 'GLB декодиране');
                    if (!scene) throw new Error('empty scene');
                    const t1 = Date.now();
                    const collada = sceneToCollada(scene); // synchronous — no callback/rAF
                    const t2 = Date.now();
                    const zipBlob = colladaToZip(collada); // synchronous — no timers to throttle
                    const t3 = Date.now();
                    console.log(`[IKEA 3D] v${SCRIPT_VERSION} done ${art}: decode ${t1 - t0}ms, collada ${t2 - t1}ms, zip ${t3 - t2}ms`);
                    saveBlob(zipBlob, base + ' (dae).zip');
                    setBtnState(btn, 'done', 'Готово: ' + base + ' (dae).zip');
                } catch (convErr) {
                    const reason = (convErr && convErr.message) ? convErr.message : String(convErr);
                    console.warn(`[IKEA 3D] v${SCRIPT_VERSION} DAE conversion failed, saving .glb:`, convErr);
                    saveBlob(new Blob([buffer], { type: 'application/octet-stream' }), base + '.glb');
                    setBtnState(btn, 'error', 'Конвертирането се провали (запазен е .glb): ' + reason);
                }
            } catch (e) {
                setBtnState(btn, 'error', 'Грешка: ' + (e && e.message ? e.message : e));
            }
        }

        function makeBtn(art, nameHint) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn--small btn--icon-secondary ikea-3d-dl-btn';
            btn._title = 'Изтегли 3D модел (.dae за Sweet Home 3D)';
            btn.title = btn._title;
            btn.setAttribute('aria-label', btn._title);
            btn._orig = iconSpan('download');
            btn.innerHTML = btn._orig;
            btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); downloadFor(art, btn, nameHint); });
            return btn;
        }

        function tileArt(tile) {
            let art = tile.getAttribute('data-product');
            if (!art) {
                const a = tile.querySelector('a[href*="/products/"]');
                const m = a && a.getAttribute('href').match(/(\d{6,8})\/?$/);
                art = m ? m[1] : null;
            }
            return art;
        }
        function tileName(tile) {
            let nameHint = '';
            const head = tile.querySelector('.at-product-tile__name, .productTitle, h2, h3');
            if (head && head.textContent.trim()) nameHint = head.textContent.trim().slice(0, 60);
            if (!nameHint) {
                try { const d = JSON.parse(tile.getAttribute('data-product-data') || '[]'); if (d[0] && d[0].productTitle) nameHint = d[0].productTitle; } catch (e) { }
            }
            return nameHint;
        }
        function addTileBtn(tile) {
            const actions = tile.querySelector('.at-product-tile__actions');
            const art = tileArt(tile);
            if (!actions || !art || actions.querySelector('.ikea-3d-dl-btn')) return;
            actions.appendChild(makeBtn(art, tileName(tile)));
        }

        // Product page: add the button next to the main wishlist (heart) button.
        function injectProductPage() {
            const wrap = document.querySelector('.at-product-page__wishlist');
            if (!wrap || wrap.dataset.ikea3d || wrap.querySelector('.ikea-3d-dl-btn')) return;
            const art = articleNo();
            if (!art) return;
            wrap.dataset.ikea3d = '1';
            const add = () => {
                const btn = makeBtn(art, productName());
                btn.classList.add('ikea-3d-dl-btn--stacked');
                wrap.appendChild(btn);
            };
            if (!HIDE_IF_NO_MODEL) { add(); return; }
            resolveModel(art).then((model) => { if (model) add(); }).catch(() => { });
        }

        // Concurrency-limited existence checks for lazily-revealed tiles, so we
        // don't fire a request for every card on the page at once.
        const checkQueue = [];
        let activeChecks = 0;
        const MAX_CHECKS = 3;
        function pumpChecks() {
            while (activeChecks < MAX_CHECKS && checkQueue.length) {
                const tile = checkQueue.shift();
                activeChecks++;
                const art = tileArt(tile);
                Promise.resolve(art ? resolveModel(art) : null)
                    .then((model) => { if (model) addTileBtn(tile); })
                    .catch(() => { })
                    .finally(() => { activeChecks--; pumpChecks(); });
            }
        }
        const tileObserver = (typeof IntersectionObserver !== 'undefined') ? new IntersectionObserver((entries, obs) => {
            for (const e of entries) {
                if (!e.isIntersecting) continue;
                obs.unobserve(e.target);
                checkQueue.push(e.target);
            }
            pumpChecks();
        }, { rootMargin: '300px' }) : null;

        // Listing pages + related-product carousels: a button on each product card.
        function injectTiles() {
            document.querySelectorAll('.at-product-tile').forEach((tile) => {
                if (tile.dataset.ikea3d) return;
                tile.dataset.ikea3d = '1';
                if (!HIDE_IF_NO_MODEL) { addTileBtn(tile); return; }
                if (tileObserver) tileObserver.observe(tile); // check when scrolled into view
                else addTileBtn(tile); // no IntersectionObserver -> just show it
            });
        }

        function injectStyle() {
            if (document.getElementById('ikea-3d-style')) return;
            const s = document.createElement('style');
            s.id = 'ikea-3d-style';
            s.textContent = [
                '.ikea-3d-dl-btn{ color:#0058a3; }',
                '.ikea-3d-dl-btn--stacked{ margin-top:8px; }',
                '.ikea-3d-dl-btn.is-done{ color:#0a8a00 !important; }',
                '.ikea-3d-dl-btn.is-error{ color:#cc0000 !important; }',
                '.ikea-3d-dl-btn .ikea3d-spin{ transform-origin:50% 50%; animation:ikea3dspin .8s linear infinite; }',
                '@keyframes ikea3dspin{ to{ transform:rotate(360deg); } }',
            ].join('\n');
            (document.head || document.documentElement).appendChild(s);
        }

        function injectAll() { injectProductPage(); injectTiles(); }

        function start() {
            injectStyle();
            injectAll();
            // Catch lazy-loaded tiles / SPA navigation (debounced).
            let pending = null;
            new MutationObserver(() => {
                clearTimeout(pending);
                pending = setTimeout(injectAll, 200);
            }).observe(document.body, { childList: true, subtree: true });
        }

        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
        else start();
    }
})();
