# Production Outputs: Cutting, DXF & PDFs (`src/lib/production/`)

This directory converts a validated `DesignDocument` + `ProductionResult` into workshop cutting layouts, CNC/laser DXF files, A3 Technical PDFs, and A4 Client Quotation PDFs.

## Key Modules

| File | Responsibility |
| :--- | :--- |
| `cutting.ts` | Sheet selection & cutting plan (`buildCuttingPlan`). `THIN_PIECE_MM = 50` separates flat panels from hollow-box builds. Handles cutter defaults (`saw` / `laser` / `cnc`), grain direction (limits rotation to 180°), and edge margins (`laser: 5mm`, `cnc: 10mm`, `saw: 0mm`). |
| `nest.ts` | 2D piece-on-sheet nesting (`nestPair`, `PairLayout`) used by `cutting.ts`. |
| `cutting-svg.ts` | Renders SVG visualizations of nested boards for both the UI (`cutting-preview.tsx`) and Technical PDF. |
| `dxf.ts` | Generates ASCII **DXF R12 (`AC1009`)** in millimeters (`$INSUNITS = 4`), one file per material (`cuttingDxf`, `cuttingDxfFiles`), with layers `SHEET` (8), `CUT` (1), `HOLES` (5), `LABELS` (7) and `BOARD_GAP = 200mm`. |
| `technical-pdf.ts` | Builds the workshop **A3 landscape** Technical PDF (`buildTechnicalPdf`) via `pdfkit` + `svg-to-pdfkit`: drawings, piece schedule, nested board sheets, shopping list, print artwork, assembly notes. **Contains no prices.** |
| `pdf.ts` | Builds the client **A4** Quotation PDF (`buildQuotationPdf`), embedding `public/brand/logo.svg` via `svg-to-pdfkit`, formatted sections, totals, VAT, and terms. |
| `quotation.ts` | Computes `quotationFigures()` / `sectionsForQuote()` consistently from `produceDesign()` + `applyCosting()` + `clientSections()`. |

## Server & Export Invariants

1. **Next.js external packages**: `pdfkit` and `svg-to-pdfkit` rely on runtime font/AFM assets and must remain listed in `serverExternalPackages` in `next.config.ts`.
2. **Blocking checks gate**: Both `src/app/api/files/technical/route.ts` and `src/app/api/files/dxf/route.ts` must verify `requireStudio()` and reject with HTTP `422` whenever `hasBlockingIssues(production.issues)` is true.
3. **DXF delivery format**: `/api/files/dxf` returns a raw `application/dxf` file when there is 1 material group, and a `JSZip` archive (`proink-cnc-files.zip`) when multiple materials have sheets.
4. **Coordinate flip in DXF**: Cutting plans use top-left origin (`y` downward); `dxf.ts` flips `y` (`height - y`) into CAD bottom-left coordinates. Keep any new shapes/holes passing through `toDxf()`.
5. **Artwork validation**: `/api/files/technical` accepts only well-formed `data:image/(png|jpeg);base64,` data URLs for print artwork.

## Testing

```bash
npx vitest run src/lib/production
```
