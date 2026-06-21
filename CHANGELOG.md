# Changelog

Version history of the ikea.bg resolver + DAE converter built on top of the
original [apinanaivot/IKEA-3D-Model-Download-Button](https://github.com/apinanaivot/IKEA-3D-Model-Download-Button).
This doubles as a record of the debugging journey, since most versions exist to
solve a specific real-world failure.

## 3.4.4
- Replaced **JSZip** with **`fflate.zipSync`** for bundling. JSZip's `generateAsync`
  schedules work via `setTimeout`, which the browser throttles to ~1/second when the
  tab isn't focused (e.g. DevTools focused), making even a tiny model's zip time out
  at 60s. `fflate.zipSync` is fully synchronous — no timers, nothing to throttle.

## 3.4.3
- Added a version stamp + per-phase timing to the console logs
  (`[IKEA 3D] vX.Y.Z … decode/collada/zip ms`) so the actually-running version and
  any slow phase are visible. (Diagnostic: an old installed copy kept shadowing edits.)

## 3.4.2
- Fixed the Collada "export timed out" hang: r137 `ColladaExporter.parse` delivers
  its result through `requestAnimationFrame` (frozen in a backgrounded/unfocused tab).
  Switched to using `parse()`'s **synchronous return value** and ignoring the callback.

## 3.4.1
- Removed the `DRACOLoader._loadLibrary` override that routed the decoder fetch through
  `GM_xmlhttpRequest`; it fed the Draco worker bad data and hung. Reverted to the
  **native gstatic decoder fetch** (proven working) and added a 60s decode timeout so
  conversion can never hang forever (falls back to `.glb`).

## 3.4.0
- **Fixed the broken library URLs** — the real cause of "three.js not loaded". The
  `examples/js/` global scripts don't exist in the npm `three` package and were removed
  from three.js in r148, so the `@require`s were loading a 77-byte error string. Pinned
  core to `three@0.137.0` (npm) and the GLTFLoader/DRACOLoader/ColladaExporter to the
  GitHub **r137** tag via jsDelivr `/gh/`. Verified the full decode→Collada→zip pipeline
  end-to-end with a real Draco GLB.

## 3.3.0
- Attempted CSP workaround: route the Draco decoder fetch through `GM_xmlhttpRequest`
  (+ `@connect www.gstatic.com`) and surface conversion errors in the button tooltip.
  (Superseded by 3.4.x once the root cause turned out to be the `@require` URLs.)

## 3.2.0
- Verified market coverage with a 100+ article test (de/de 58% → +gb/en+se/sv 74% →
  +fr/fr 76%, ≈95% of all obtainable models). Added `fr/fr` to the default market list.
- **Dropped the rotera "mini" fallback** — it `401`s cross-origin and rescued 0/108,
  i.e. pure wasted requests. Resolution is now high-quality JSON-LD only.

## 3.1.0
- Added **in-browser GLB → DAE (Collada) conversion** so models import into
  Sweet Home 3D with textures: GLTFLoader + DRACOLoader decode, ColladaExporter writes
  `.dae` + textures, bundled into a zip. Falls back to `.glb` if conversion fails.

## 3.0.0
- Replaced the ikea.bg "open ikea.com search" bridge with a **direct downloader**.
  Resolves the model from `ikea.com` by article number via `GM_xmlhttpRequest` (CORS
  bypass), reading the `3DModel` JSON-LD `contentUrl` from the product page HTML.
- Multi-market resolution (a product can be 3D in one market but not another).
- Inline download buttons next to the wishlist ❤️ on product pages and on every
  product card (listings + carousels), styled like ikea.bg's own buttons.
- Optional `HIDE_IF_NO_MODEL` pre-check (lazy, concurrency-capped on listings) so the
  button only appears when a model exists.
- `.com` side moved onto `unsafeWindow` so its hooks keep working under the `@grant`
  sandbox now required for `GM_xmlhttpRequest`.

## ≤ 2.3.0 (upstream + early bridge)
- Original `ikea.com` "View in 3D → download `.glb`" downloader from
  [apinanaivot/IKEA-3D-Model-Download-Button](https://github.com/apinanaivot/IKEA-3D-Model-Download-Button),
  plus an early ikea.bg "bridge" button that just opened an `ikea.com` search for the
  article number.
