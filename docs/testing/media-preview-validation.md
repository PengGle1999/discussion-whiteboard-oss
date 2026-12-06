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

The post-66a4b3d candidate passed 1,804 tests across 173 files and the production/type-check build. Static review found no blocking issue. It adds explicit custom-split pie-of-pie/bar-of-pie, bounded orthographic clustered box columns and surface3D wireframes. These are simplified previews, not Office pixel-equivalent rendering. Automatic/threshold splits, other 3D configurations, filled surfaces/contours and map polygon decoding remain unsupported.

Two independent writer-generated XLSX fixtures (XlsxWriter and openpyxl) are maintained under `src/preview/fixtures/independent-charts`, with a generator, hashes and numeric oracles. Nine traditional and six advanced worksheets pass parser integration assertions. The six advanced sheets were each visually inspected in the Windows in-app browser; formal Save followed by opening a new tab retained the surface preview and the traditional dual-axis preview. This is not an Excel-desktop or Linux acceptance result. Excel desktop launch did not yield a usable session.

The openpyxl workbook exposed ExcelJS's prefix-sensitive drawing parser. After original-package safety validation, ExcelJS now receives a disposable cell-only ZIP copy; media parsing still consumes the untouched original. Regression tests retain tables, hyperlinks, merged cells, formatting and chart content. No external fetch or formula execution was introduced.

During acceptance, an old tab retained the earlier script bundle even after reload; a new tab loaded the rebuilt bundle. Imported objects could also lie below the initial viewport: panning revealed the preserved objects. Initial import/reopen visibility remains a usability follow-up, not data loss.

## Update conditions

Update this matrix and repeat affected screen checks when parser allowances, chart semantics, render bounds, worksheet controls or persistence behavior changes. Do not replace missing type support with a silent approximation.
