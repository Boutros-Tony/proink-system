# Geometry, Modular Engine & Costing (`src/lib/systems/`)

This directory is the pure domain core of ProInk Studio: the millimeter `DesignDocument` model, 3D/2D geometry compilation, structural validation, price book, finishing calculations, and client quotation sectioning. Keep modules here pure/deterministic (no React, no Supabase client imports).

## Core Data Model (`modular/schema.ts`)

- `DesignDocument` (`schemaVersion: 1`, `system: "modular_exhibition"`, `units: "mm"`):
  - `envelope`: `{ width, depth, height }` in mm.
  - `module`: base structural module pitch in mm.
  - `walls`: **exactly 4 walls**, one per edge (`back`, `left`, `right`, `front`), validated by `superRefine`.
  - `features`: discriminated union (`counter`, `fascia`, `lightbox`, `spotlight`, `floor`).
  - `parts`: custom carpentry/joinery pieces (`ScenePart`) with material (`paint | mdf | wood | laminate | metal | glass`), optional rounded corners (`cornerRadiiSchema`), corner cuts (`chamferSchema`), openings/holes, arcs, tilts, and groups.
  - `assembled?: boolean`: tracks whether cut-list pieces have been placed into 3D (adding new pieces clears it).
  - `jobMaterials?: PricedMaterial[]`: estimated sheets scoped to this job only (max 20) — defined in `schema.ts` to avoid an import cycle with `materials.ts`.
  - `review?: ProductionReview`: latest foreman production-check findings and questions.
- Always open untrusted JSON via `openDesignDocument()` (`ready` | `unavailable` for `custom_carpentry` | `invalid`).

## Modular Pipeline (`src/lib/systems/modular/`)

- **Mutating documents**: `ops.ts` (add/update/move/remove/group parts), `patch.ts` (`applyDesignPatch`, `createEmptyDesign`), `elements.ts` (`placeElements`, `resolveItemId`), `assemble.ts` (`arrangeParts`, `checkAssembly`, `placementSchema`), `review.ts` (`setReview`, `reviewIssues`).
- **Geometry & compilation**: `compile.ts` (`compileDesign`), `geometry.ts` (`faceAxes`, `faceShape`, `flatPiece`, `stockBarCount`), `round.ts` / `round-geometry.ts`, `front-face.ts`, `outline.ts`, `measure.ts`, `images.ts`, `drawings.ts` (plan, elevation, technical SVGs, piece schedule, assembly notes).
- **Production & validation**: `produce.ts` (`produceDesign` → BOM `lines`, `cuts`, `bars`, `panels`, `materials`, `cutting` plan, `laborHours`, `subtotalCents`, `issues`) and `validate.ts` (`validateDesign`, `hasBlockingIssues`).
- **Diffs**: `change-report.ts` produces human-readable summaries of part changes for AI tool outputs.

## Price Book, Costing & Quotation Sections

- **Standing shop prices** (`materials.ts`, `catalog.ts`, `shop-list.ts`, `finishing.ts`, `equipment.ts`):
  - `PriceBook` combines `materials` (boards/m² sheets), `items` (non-board shop items: hardware, consumables, labor, logistics), `catalog` (SKU unit costs), and `rules` (`ShopRules`: edge banding/filler, coats, spray waste).
  - `bookForJob()` in `modular/job-materials.ts` overlays `document.jobMaterials` onto the shop book without mutating the shop book.
- **Per-job costing** (`costing.ts`):
  - `Costing` (`version: 1`) holds `overrides` (per-line unitCents/quantity/excluded), `extras` (`source: "data" | "new" | "manual"`), `review` (`CostReview` with `designKey` fingerprint), `sections`, and `quote` (`QuoteMeta`).
  - `applyCosting()` merges `produceDesign().lines` with `Costing`. **Never** mutate `PriceBook` from `costing.ts`.
- **Client-facing quote sections** (`sections.ts`, `types.ts`):
  - `QUOTE_GROUPS` defines the canonical print order (`structure` → `other`).
  - `clientSections()` / `quoteTotals()` build item-grouped quotation sections with per-client margin and VAT, preserving manually typed sell prices.

## Testing

Every geometry, costing, and validation change should have unit tests beside it:

```bash
npx vitest run src/lib/systems
```
