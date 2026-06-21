# IKEA 3D Model Downloader (BG)

A [Tampermonkey](https://www.tampermonkey.net/) userscript that adds a **download button for IKEA 3D models** — and, on the Bulgarian franchise site **[ikea.bg](https://www.ikea.bg/)** (which ships no 3D assets of its own), resolves the model from `ikea.com` by article number and converts it **in the browser** to a **Sweet Home 3D–ready `.dae` (Collada) zip**.

> **Based on** [apinanaivot/IKEA-3D-Model-Download-Button](https://github.com/apinanaivot/IKEA-3D-Model-Download-Button) — the original `ikea.com` "View in 3D → download `.glb`" button. This fork keeps that downloader and adds the entire ikea.bg resolver + DAE converter on top. (The original repository has no license; see [Credits](#credits--license).)

---

## What it does

- **On `ikea.com` product pages:** keeps the original behavior — detects the "View in 3D" button and adds a button to download the `.glb`.
- **On `ikea.bg`** (product pages **and** category/listing pages):
  - Adds a download button next to the ❤️ wishlist button on product pages, and on every product card in listings + related-product carousels.
  - Resolves the product's global IKEA article number against real `ikea.com` markets (ikea.bg itself has no 3D models).
  - Downloads the high-quality PIP `.glb`, then **converts it to a `.dae` zip** (Collada + textures) entirely client-side, ready for **Sweet Home 3D** (`Furniture → Import furniture`).
  - Only shows the button when a model actually exists (optional pre-check).

## Install

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension.
2. Install the script from the raw URL (Tampermonkey will detect the `.user.js` and offer to install):
   **[`ikea-bg-3d.user.js`](https://github.com/sashkoangelov/ikea-bg-3d-downloader/raw/main/ikea-bg-3d.user.js)**
3. Open any `ikea.bg` product or category page (or an `ikea.com` product page) and use the download button.

> On first conversion, Tampermonkey silently fetches the bundled libraries (three.js r137, fflate) via `@require` and is pre-authorized (`@connect`) to reach `ikea.com`, `web-api.ikea.com`, and `gstatic.com`. No permission prompts are expected.

## Configuration

Edit the constants at the top of the script:

| Constant | Default | Purpose |
|---|---|---|
| `IKEA_COM_LOCALE` | `'de/de'` | Primary `ikea.com` market to resolve models against. Must be a real `ikea.com` market — **not** `bg/bg` (Bulgaria is franchise-only). |
| `IKEA_COM_MARKETS` | `['de/de','gb/en','se/sv','fr/fr']` | Markets tried in order until a model is found. A product can be 3D in one market but not another. Trim to `[IKEA_COM_LOCALE]` for the lightest lookups. |
| `HIDE_IF_NO_MODEL` | `true` | Pre-check each product and only show the button when a model exists. Costs ≥1 request per item (lazy + concurrency-capped on listings). Set `false` to always show the button. |

## How it works (the interesting part)

This was reverse-engineered against the live sites; the key findings:

- **ikea.bg has no native 3D.** Its product pages carry the global 8-digit IKEA article number, but no 3D assets. The same model file is global; only *availability* varies by market.
- **The model lives in `ikea.com`'s page HTML.** Every `ikea.com` product page embeds a `<script type="application/ld+json">` with `"@type":"3DModel"` whose `contentUrl` is the high-quality Draco-compressed `.glb` (`web-api.ikea.com/dimma/...`). No "View in 3D" click required.
- **Slug-less resolution.** `https://www.ikea.com/<market>/p/-s<article>/` (and `/-<article>/`) redirects to the canonical product page, so the full slug isn't needed — just the article number.
- **CORS is the constraint.** From the `ikea.bg` origin, plain `fetch()` to `ikea.com` / `web-api.ikea.com` is blocked. The script uses `GM_xmlhttpRequest` (with `@connect`) to bypass it.
- **Multi-market coverage.** Models genuinely differ by market. A 108-article sample across IKEA categories:

  | Markets | Coverage of obtainable models |
  |---|---|
  | `de/de` only | 58% |
  | `+ gb/en + se/sv` | 74% |
  | `+ fr/fr` | 76% |

  The 4-market sweep captures **~95% of every model that exists on `ikea.com` at all** (the remainder are genuinely model-less in every market — fabrics, component SKUs, some glassware). Chasing the last few needs many more markets per lookup, which isn't worth the request cost.
- **The rotera "mini" AR model was dropped.** `web-api.ikea.com/<market>/rotera/data/model/<art>/` returns a smaller AR `.glb`, but it requires a product-page referer and `401`s cross-origin — it rescued **0/108** in testing, so it's pure wasted requests.

### GLB → DAE conversion

All client-side, via `@require`d libraries:

1. **`GLTFLoader` + `DRACOLoader`** (three.js **r137**) decode the Draco-compressed `.glb`. The Draco decoder is fetched from `gstatic.com` and runs in a Web Worker.
2. **`ColladaExporter`** (three.js r137) writes the `.dae` + PNG textures (synchronously).
3. **`fflate.zipSync`** bundles `model.dae` + `textures/` into a single `.zip` Blob.

If conversion fails for any reason, the script falls back to saving the raw `.glb` so you never end up empty-handed.

## Sweet Home 3D

- Import via **`Furniture → Import furniture…`** and select the `.zip` (desktop Sweet Home 3D accepts a zip containing a `.dae`). If the zip is rejected, unzip and import `model.dae` with the `textures/` folder beside it.
- **Units:** Collada keeps the model in **metres**; Sweet Home 3D expects cm. Set the real dimensions in the import wizard (the article number is in the filename if you need to look them up).

## Why three.js **r137** specifically

three.js removed the global (non-module) `examples/js/` scripts in **r148**, and they were never shipped in the npm package. r137 (pulled from the GitHub tag via jsDelivr `/gh/`) is a stable era that still exposes `THREE.GLTFLoader` / `THREE.DRACOLoader` / `THREE.ColladaExporter` as globals attaching to `window.THREE`, which is what a `@require`-based userscript needs.

## Known quirks / lessons learned

The converter dodges three separate **timer-throttling traps** — browsers freeze `requestAnimationFrame` and throttle `setTimeout` when a tab isn't focused (e.g. while DevTools has focus):

- `ColladaExporter` delivers its result via `requestAnimationFrame` → we use its **synchronous return value** instead.
- `JSZip.generateAsync` schedules work via `setTimeout` → replaced with **`fflate.zipSync`** (no timers).
- Draco decoding runs in a **Web Worker** (Workers aren't throttled), so decode is unaffected.

A 60-second timeout guards the decode step so the button can never hang forever; on timeout it falls back to the `.glb`.

See [CHANGELOG.md](CHANGELOG.md) for the full version history.

## Credits & License

- Original concept and `ikea.com` downloader: **[apinanaivot/IKEA-3D-Model-Download-Button](https://github.com/apinanaivot/IKEA-3D-Model-Download-Button)** (no license stated by the original author).
- ikea.bg resolver, multi-market lookup, in-browser DAE conversion, and UI: this repository.
- Bundled at runtime: [three.js](https://threejs.org/) (MIT), [fflate](https://github.com/101arrowz/fflate) (MIT), [Draco](https://github.com/google/draco) decoder (Apache-2.0, via gstatic).

This project's own additions are released under the [MIT License](LICENSE). Because the upstream project carries no explicit license, treat the original portions as "all rights reserved" by its author and the attribution above as a courtesy credit.

*Not affiliated with or endorsed by Inter IKEA Systems B.V. or House Market (ikea.bg). For personal use; respect IKEA's terms and the assets' copyright.*
