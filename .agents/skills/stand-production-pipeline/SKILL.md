---
name: stand-production-pipeline
description: >-
  Workflow for changing stand geometry, DesignDocument schema, board cutting,
  nesting, costing/price-book calculations, DXF export, Technical PDF, or
  Quotation PDF generation across src/lib/systems/ and src/lib/production/. Use
  when editing modular stand parts, materials, BOM lines, or export routes.
---

# Stand Geometry, Costing & Production Pipeline

Use this runbook when modifying anything along the pipeline from `DesignDocument` → `produceDesign()` → cutting/DXF/PDF exports.

## 1. Trace the Pipeline End-to-End

1. **Schema & Ops** (`src/lib/systems/modular/schema.ts`, `ops.ts`, `patch.ts`, `elements.ts`, `assemble.ts`)
   - All dimensions are in **millimeters**; `walls` must always have all 4 edges (`back`, `left`, `right`, `front`).
   - Adding new pieces clears `document.assembled`.
   - New part features (corners, chamfers, holes, arcs, tilts) must be handled consistently across `geometry.ts`, `compile.ts`, `drawings.ts`, and `cutting.ts`.
2. **Production & Costing** (`src/lib/systems/modular/produce.ts`, `materials.ts`, `costing.ts`, `sections.ts`)
   - `produceDesign()` compiles geometry, validates issues, packs extrusion bars, estimates boards (`bookForJob()`), computes finishing, and produces `ProductionResult`.
   - All money values are integer **cents**.
   - Never mutate `PriceBook` from job-level `costing.ts` or `jobMaterials`.
3. **Cutting & Nesting** (`src/lib/production/cutting.ts`, `nest.ts`, `cutting-svg.ts`)
   - `THIN_PIECE_MM = 50` separates flat panels from hollow-box builds.
   - Respect material `cutter` (`saw | laser | cnc`), `grain` (blocks 90° rotation), and `edgeMarginMm`.
4. **Exports & API Gates**
   - `src/lib/production/dxf.ts` + `src/app/api/files/dxf/route.ts` — ASCII DXF R12 (`AC1009`), mm (`$INSUNITS = 4`), layers `SHEET`, `CUT`, `HOLES`, `LABELS`; flips `y` via `toDxf()`. Returns single `.dxf` or `.zip`.
   - `src/lib/production/technical-pdf.ts` + `src/app/api/files/technical/route.ts` — A3 landscape workshop pack (**no prices**).
   - `src/lib/production/pdf.ts` + `src/lib/production/quotation.ts` + `src/app/api/quotes/route.ts` — A4 client quotation PDF.
   - Both `/api/files/dxf` and `/api/files/technical` must preserve `requireStudio()` and block with HTTP `422` when `hasBlockingIssues(production.issues)` is true.
   - Keep `pdfkit` and `svg-to-pdfkit` in `serverExternalPackages` in `next.config.ts`.

## 2. Verify

1. Add or update unit tests next to the modified module (`*.test.ts`).
2. Run both domain and production test suites:
   ```bash
   npx vitest run src/lib/systems src/lib/production
   ```
3. If you changed `schema.ts`, `costing.ts`, or `materials.ts`, run the full unit suite to catch AI/UI/file-format consumers:
   ```bash
   npm test
   ```
