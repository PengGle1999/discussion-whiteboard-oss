# Embedded media preview / 內嵌媒體預覽

This reference describes the local, unreleased candidate based on v0.1.1. It is not a claim that v0.1.1 already includes these changes.
本頁描述 v0.1.1 基礎上的未發布候選，不代表已發布版本具有以下修正。

## Supported projection / 已實作範圍

| Format | Projection | Remaining limits |
|---|---|---|
| PowerPoint SVG | Bounded static SVG paths, shapes, text, gradients, clipping and transforms; SVG-only and SVG with PNG fallback | No script, external resources, DTD/custom entities, embedded image/use, animation, filters or masks; not arbitrary SVG support |
| Excel images | Embedded PNG/JPEG/GIF at worksheet drawing anchors | Cropping/rotation is disclosed as an original-image approximation; external images are not fetched |
| Excel charts | Bar/column, line, area, pie, doughnut, scatter, bubble, radar, HLC/OHLC stock; supported stacking and common-axis combinations | Cached values only, no formula recalculation; not pixel-identical to Excel |
| Advanced axes | Paired primary/secondary value axes, logarithmic/reversed scales, explicit bounds, reversed categories and numeric X | Custom crossings/display units, date/series axes, mixed category/XY combinations and ambiguous axes remain unsupported |
| Modern chartEx | Waterfall, funnel, multilevel treemap/sunburst, explicit-bin histogram, Pareto, box-and-whisker | Bounded cached single-series configurations; not all Excel-generated variants |
| Unsupported charts | Anchored placeholder and visible warning | 3D/surface/map and unrecognized configurations; placeholders do not count as type support |

已補次座標軸、對數／反向軸，以及瀑布、漏斗、多層樹狀／旭日、明確分箱的直方／柏拉圖與箱形圖。仍待 3D／曲面／地圖、自動分箱及其他配置；趨勢線／誤差線等缺漏會提示，不宣稱完整支援。

## Data flow and bounds / 資料流程與限制

- The bounded, cancellable Office worker validates the archive before XML/media projection. SVG validation is a static allowlist, not executable DOM sanitization. Existing package size and unsafe-content restrictions remain.
- XLSX drawing relationships map media to visible sheets. Chart SVG is generated only from escaped cached data and application-owned markup; no source SVG or formulas are executed.
- Images and generated charts share a 32-million-pixel and 16-MB encoded-output budget, with a 100-drawing cap. Repeated references count toward decoding cost. Per-SVG input is limited to 256 KiB / 3,000 elements / 32 levels / 4 million pixels.
- The browser waits for local image decoding before creating the canvas PNG. Transient decoded images are held in a WeakMap, not persisted. Cancellation and the existing workbook timeout stop decoding waits.
- Canvas snapshots, worksheet selection and undo use the existing image/attachment representation; no persisted schema migration or new dependency was introduced.
- Original attachments remain downloadable. A preview failure after successful storage is reported separately from an attachment-save failure.

## Actual screen acceptance / 實際畫面驗收

Windows Codex in-app browser, 1440 × 900, isolated synthetic library. No user boards or private documents were used. Linux acceptance of this candidate is still pending.

| Check | Observed result |
|---|---|
| PPT SVG-only first slide | Gradient, text and unique yellow triangle visible on the canvas; no raster fallback exists on this slide |
| PPT second slide with PNG fallback | SVG-only yellow triangle visible, proving it is not merely the PNG fallback |
| PPT save/reload | Second slide and SVG artwork retained |
| Excel gallery | Embedded checkerboard image and all nine chart families visibly drawn; all ten browsing images loaded |
| Excel sheet switching | Second-sheet green/teal image replaces the gallery; third-sheet unsupported axes display a placeholder and reason |
| Excel save/reload | Both second-sheet image and, in a separate save/reload, the nine-chart gallery retained |
| Workbook controls | Browse/end/refresh controls visible within the 1440 × 900 viewport, including after sheet changes |

Screenshots are synthetic evidence, not product mockups:

![SVG slide after reload](../images/media-preview-svg.jpg)
![Excel gallery after reload](../images/media-preview-excel.jpg)

The fixtures are generated in `src/preview/officeSvgFixtures.ts` and the isolated local acceptance workspace. Unit regressions cover XML/resource rejection, cached chart values, sparse data, shared bubble sizing, multiple doughnut rings, drawing positions, aggregate decoding limits, cancellation and image retention. The full suite passed 1,719 tests across 167 files. Subsequent SVG/chart boundary changes passed 102 targeted tests across five files; the final type-check and production build passed. Linux was not run.

## Additional acceptance finding / 額外驗收發現

During repeated rebuild/reload testing, an old open page retained a previous asset bundle; saving and reloading the page restored worksheet browsing. Separately, one existing synthetic board rejected a save with `workspace-sequence-conflict`. The cause was initially unknown. Save As successfully preserved the gallery in a new board, and reload displayed all nine charts and the image. This is evidence for preview persistence, not proof that every save/retry path passes. This conflict was subsequently reproduced as manual Save bypassing the autosave queue and fixed; see [save ordering verification](save-sequence-validation.md). Sequence checks remain intact.

## Advanced chart acceptance / 進階圖表驗收

The follow-up candidate passed 1,764 tests in 169 files and the production/type-check build. Review then identified a decimal histogram boundary case; it was reproduced in a failing test and fixed by comparing actual bin edges. The final focused run passed 44 tests (including left/right decimal endpoints), and the final production/type-check build passed. The refreshed seven-chart canvas was saved and reopened again.

- Six synthetic worksheets visually checked: dual-axis combination, reversed logarithmic scale, clipped explicit bounds, reversed numeric X, reversed categories, and an invalid-axis placeholder. Dual-axis preview survived Save and reload.
- Seven modern chartEx charts visibly appeared in the canvas; all seven browse images decoded at 480 × 320. Save and reload retained the gallery. Histogram labels, Pareto cumulative line, hierarchy groups and the box outlier were visible.
- Modern caches require complete values/categories, explicit binning and quartile methods. Automatic histogram bins, under/overflow bins, multiple primary modern series and non-auto value scaling are rejected instead of guessed. Parent hierarchy totals are accumulated from complete paths. Styles are simplified.
- The modern fixture is schema-based synthetic XML, not an independently produced Excel workbook. Real Excel-generated modern-chart compatibility and Linux rerun remain pending. These checks prove the tested configurations only.

![Dual-axis combination](../images/advanced-chart-dual-axis.jpg)
![Seven modern charts after reload](../images/advanced-chart-modern.jpg)

## Independent workbook follow-up / 獨立活頁簿驗收

The post-66a4b3d candidate passed 1,804 tests across 173 files and the production/type-check build. Static review found no blocking issue. It adds explicit custom-split pie-of-pie/bar-of-pie, bounded orthographic clustered box columns and surface3D wireframes. These are simplified previews, not Office pixel-equivalent rendering. At that stage, automatic/threshold splits, other 3D configurations, filled surfaces/contours and map polygon decoding were unsupported; the following section records the subsequent expansion.

Two independent writer-generated XLSX fixtures (XlsxWriter and openpyxl) are maintained under `src/preview/fixtures/independent-charts`, with a generator, hashes and numeric oracles. Nine traditional and six advanced worksheets pass parser integration assertions. The six advanced sheets were each visually inspected in the Windows in-app browser; formal Save followed by opening a new tab retained the surface preview and the traditional dual-axis preview. This is not an Excel-desktop or Linux acceptance result. Excel desktop launch did not yield a usable session.

The openpyxl workbook exposed ExcelJS's prefix-sensitive drawing parser. After original-package safety validation, ExcelJS now receives a disposable cell-only ZIP copy; media parsing still consumes the untouched original. Regression tests retain tables, hyperlinks, merged cells, formatting and chart content. No external fetch or formula execution was introduced.

During acceptance, an old tab retained the earlier script bundle even after reload; a new tab loaded the rebuilt bundle. Imported objects could also lie below the initial viewport: panning revealed the preserved objects. Initial import/reopen visibility remains a usability follow-up, not data loss.

## Extended 3D, surfaces and offline maps / 三維、曲面與離線地圖

The next candidate after `6d07d61` implements the following **simplified cached-data previews**. These do not claim Office pixel-level equivalence.

| Family | Supported configuration | Remaining limits |
|---|---|---|
| 3D columns/bars | Horizontal/vertical; clustered, depth-separated standard, stacked and positive percent-stacked; box, cylinder, cone, pyramid; non-stacked ToMax truncation | Negative percent stacks and stacked ToMax are rejected |
| 3D line/area | Standard, stacked, positive percent-stacked; shared depth for stacked areas | Custom point styles, trend/error lines and special axes remain unsupported |
| 3D pie | One complete nonnegative cached series | Exploded, multi-series, negative and all-zero pies are rejected |
| Surface | Filled/wireframe 3D; 2D filled contours and contour lines, using triangular linear interpolation and eight equal bands | Office band styling and advanced axes are not reproduced |
| 3D view | Zero/reversed rotation, orthographic and perspective views, height/depth ratios | Material, lighting and font styling are simplified; mixed 3D chart combinations rejected |
| Map | `geoCache/clear`, numeric cached values, explicit `entityId` dimension and matching polygon data; bounded Bing point decompression; equirectangular schematic | Binary cache serialization, name-only geocoding and missing boundaries are unsupported; no remote lookup or basemap |

The independent openpyxl workbook contains 21 worksheets. Its source cells, saved caches and XML view settings are recorded in `src/preview/fixtures/remaining-charts/manifest.json`. openpyxl readback resets some view settings, so XML verification is recorded separately and the original fixture is never re-saved. The map workbook is **manually authored chartEx XML in an XLSX package with fictional rectangular regions**, not an independently generated Office map. The decoder also uses the published Bing algorithm vector as an independent numerical oracle.

Source specifications: [GeoPolygon](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-odrawxml/0462abd6-817c-4313-b795-e4fc87ef43f9), [point compression](https://learn.microsoft.com/en-us/bingmaps/rest-services/elevations/point-compression-algorithm), [entity identifiers](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-odrawxml/0bad2d53-91bb-4c50-a5af-b38831ee7123), [geoCache](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-odrawxml/e926e112-d64d-45d3-b536-dfd73ca93db0).

Security: no new dependency, formula execution, network request or raw SVG passthrough. Maps are bounded to 20,000 decoded points and 2,000 values; repeated longitude wrapping has constant work per point and rejects excess span early. 3D retains 2,000 source points, 64 series, 40,000 geometry primitives and an 8 MiB generated SVG limit, in addition to workbook-wide media budgets.


Final verification: 176 test files / 1,841 tests passed, with type-check and production build passing. The bounded static reviews closed the percent-normalisation, depth-order and longitude-wrap findings; dependency lock fingerprints remained unchanged.

Screen acceptance (2026-12-06, Windows in-app browser): all 21 independent 3D/surface worksheets and both map worksheets were inspected in isolated storage. Review exposed a stacked-area depth gap; stacked series now share depth, with edge-coincidence regressions. Final-build rechecks covered stacked/percent areas, line contrast, pie legend colours, filled surface bands and coloured contour keys. Formal Save and a new-tab reopen retained the chart and map previews; the binary-map sheet visibly explains its unsupported cache. New tabs were used because an older tab retained a previous bundle. Native Excel generation and Linux execution were not verified.

![Final contour preview](advanced-chart-contour-acceptance.jpg)
![Offline fictional regions](offline-map-acceptance.jpg)

## Binary caches and special 3D configurations / 二進位快取與特殊三維配置

Baseline `2e00c60` was committed and pushed to public `main` on 2026-12-07. The following changes are a later, uncommitted candidate, not a new Release. The preceding table describes the baseline; this section supersedes its binary-cache, exploded-pie and axis limitations only where stated.

- Map decoding now accepts bounded raw-DEFLATE `geoCache/binary`, including the Z_SYNC_FLUSH termination observed in Microsoft's published [Map Chart samples](https://support.microsoft.com/en-us/excel/create-a-map-chart-in-excel). Decoded XML must have a chartEx clear root; the existing XML, point-count and output budgets still apply. Expansion stops at 8 MiB; encoded input is limited to 5,600,000 characters. It never executes formulas or requests a geocoding service.
- The observed `1,` polygon ring prefix is accepted. When the entityId dimension is absent, each label must match exactly one stored geoData entityName. Numeric colorVal caches are accepted. Missing or ambiguous matches remain explicit unsupported cases, not inferred locations.
- Eight binary cache parts from the official Microsoft sample decoded in a separate Node test. An independent Barbados polygon check returned 335 points within its expected geographic bounds. The original XLSX SHA-256 is `e2b7b267b7b6a8d33c2e5cf65521c919044b018e447bf1537bb19d5509fe2962`. This is **decoder evidence only**: its roughly 19 MiB chart XML, over one million polygon points and formula-only chart dimensions exceed this preview's current limits. The full official workbook did not pass canvas acceptance. The downloaded workbook is not redistributed.
- 3D previews add explicit series order, pie/slice explosion and solid RGB slice colors; explicit min/max clipping, reversed category/value/series directions and positive non-stacked logarithmic value axes. A follow-up review reproduced and corrected horizontal clipping on the wrong coordinate, logarithmic underflow and rejection of non-contiguous order values.

Windows in-app browser acceptance used `special-3d.xlsx` (four sheets written through openpyxl) and `binary-map.xlsx` (two schema-based fictional map sheets). Each 3D sheet, the binary map and its invalid-cache warning were inspected. Formal Save and a new-tab reopen retained the logarithmic line and binary map. The map first-sheet label remains `map_clear`, but package inspection confirms that its geometry is binary-only. Initial objects lay below the viewport and required panning; this visibility issue remains a separate usability follow-up. These are simplified previews, not Office pixel-equivalent rendering or Linux acceptance.

Verification: 178 files / 1,868 registered tests passed before the final three boundary corrections; the final affected 3D suite passed 47 tests across three files and the final type-check/production build passed. A final namespace-validation correction passed 32 targeted tests across three files (binary decoder, special 3D and packaged workbooks), followed by another successful type-check/production build. Two additional official-cache tests passed independently. No dependency was added. Test totals include test registrations imported by the map integration fixture; they are not counts of distinct user scenarios.

Earlier gaps (see follow-up below): date axes, explicit crossing positions/display units, custom surface value scales, mixed 3D combinations, negative percentage stacks, stacked ToMax shapes, non-pie point styling and trend/error-line settings; missing or formula-only map values, ambiguous names and oversized geographic caches. Unsupported placeholders preserve evidence but do not complete those feature requests. Native Excel-generated end-to-end map and Linux corrected-version acceptance remain unverified.

![Binary map on the canvas](binary-map-acceptance.jpg)
![Special logarithmic 3D chart](special-3d-acceptance.jpg)

## Original-file retest after 2e00c60 (2026-12-07)

The Linux tester reported incorrect numbering, blocked space-separated lists and SVG slides, and offscreen worksheet controls. Windows in-app browser testing used the four matching SHA-256 originals, kept outside the public tree. Both list-tab.docx and list-space.docx showed 1 and 2 on canvas. pptx-svg.pptx showed a green rectangle and pptx-png.pptx retained its yellow inset. The SVG file stores SVG bytes under both PNG and SVG names. Static SVG validation still applies. Number materialization covers simple top-level decimal labels ending in a period. Other numbering styles were not verified.

At 1440 x 900 with special-3d.xlsx, Browse worksheet ended at y=892 at scroll offsets 0 and 738 and could be activated from the first screen. This tests control placement, not the Linux environment or visibility of every worksheet object. Follow-up Windows acceptance in a fresh tab verified canvas status for both Word files, both presentations and the workbook on reopen. Undo changed only the newly imported card to Original retained. Redo restored Preview on canvas. The final App and card suites passed 107 tests. Linux retest pending.

## Axis gallery / 特殊配置驗收

2026-12-07 — Imported [axis-gallery.xlsx](../../src/preview/fixtures/remaining-charts/axis-gallery.xlsx) through the local whiteboard attachment chooser. Inspected ten sheets in the Windows in-app browser. Saved and reloaded the last sheet with both series visible.

- Signed percent stacks, stacked coneToMax and pyramidToMax, single RGB bar override.
- Reversed surface, contour clipped to 12–32, display divisor 10 with crossing at 20, daily dates with unequal intervals.
- [Linear fit and fixed ±3 Y errors](axis-trend.jpg) and [shared-axis 3D area and line](axis-mixed.jpg).

十張合成工作表均已在白板查看，儲存重開驗證最後一張組合圖。三維投影仍為簡化預覽。該批未涵蓋多軸組合、月年日期刻度、非線性趨勢與自訂誤差，也未比對 Excel 原生像素或 Linux 畫面。

## Secondary axes and overlays / 雙軸與趨勢

2026-12-07 — Windows in-app browser, local build based on 2bab17e. Import [overlays.xlsx](../../src/preview/fixtures/remaining-charts/overlays.xlsx) via attachments and browse all nine sheets.

- [Dual axes](overlay-dual.jpg): standard 3D area and line, shared categories, independent linear value axes (0–4000 and 0–40). The area must not hide any orange segment.
- [Months](overlay-months.jpg) and years: January, February, April, June and 2023, 2024, 2026, 2028 retain gaps. Labels include intervening periods.
- Exponential, logarithmic, power, [polynomial](overlay-poly.jpg) and trailing two-point average on category-based 3D lines. Polynomial degrees 2–6 require more observations than the degree. No forecast or forced intercept.
- [Custom Y errors](overlay-errors.jpg): positive 8/3/12/6 and negative 2/9/1/12. Saved and reloaded this sheet, then returned to the month view.

九張合成工作表已逐張檢視。使用檔內快取，不計算外部公式。該批雙軸驗證共用分類的三維面積與折線組合，趨勢與誤差限一般分類折線。未驗 Linux 或 Excel 像素一致性。

## Column and line combinations / 柱線組合與首屏

2026-12-07 — Independent Linux report for 2bab17e: axis-gallery.xlsx passed all ten sheet switches, individual saves and reopens at 1440×1700, Chromium 141. Download SHA-256 matched. Two follow-ups below were verified locally on Windows only.

- [Column workbook](../../src/preview/fixtures/remaining-charts/columns.xlsx): checked [3D dual-axis columns with line](columns-dual.jpg), shared-axis columns with line, and 2D line-first ordering. The 3D combination uses vertical standard or clustered columns with a standard line on common categories.
- At 1440×900 from scroll offset 0, Browse worksheet moved the page to 447. The first chart occupied y=557–833. [Contour sheet](contour-viewport.jpg) showed eight bands from 12 to 32 instead of the original 8 to 40.

本機已驗三張柱線圖、首屏定位與等高線圖例。新版尚未經 Linux 複驗。超出視窗高度的物件仍需捲動。

## Update conditions

Update this matrix and repeat affected screen checks when parser allowances, chart semantics, render bounds, worksheet controls or persistence behavior changes. Do not replace missing type support with a silent approximation.
