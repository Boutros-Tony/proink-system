# ProInk Studio (`proink-system`)

ProInk Studio is an internal Next.js + Supabase + Three.js + multi-provider AI workbench for designing, costing, quoting, checking, and exporting exhibition stands and custom display joinery (CNC cutting plans, DXF, Technical PDF, Quotation PDF, GLB, and optional live Blender bridge).

## Stack & Commands

- **Framework**: Next.js `16.4.6` (App Router, Turbopack, `src/proxy.ts` instead of `middleware.ts`), React `19.3.0`, TypeScript `strict: true`, Tailwind CSS v4 (`@tailwindcss/turbopack`).
- **AI**: Vercel AI SDK v7 (`ai`, `@ai-sdk/react`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`).
- **3D & Production**: Three.js, `@react-three/fiber`, `@react-three/drei`, `pdfkit`, `svg-to-pdfkit`, `jszip`, `opentype.js`, `sharp`.
- **Database & Auth**: Supabase (`@supabase/ssr`, `@supabase/supabase-js`) with PostgreSQL RLS.
- **Path alias**: `@/*` maps to `./src/*`.

```bash
npm run dev       # Local Next.js dev server (Turbopack)
npm test          # Vitest unit suite (src/**/*.test.ts, node env)
npm run eval      # Live LLM production-check evals (evals/**/*.eval.ts)
npm run lint      # ESLint (eslint-config-next)
npm run build     # Production build check
```

Optional local env vars: see `.env.example` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`, plus one or more of `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`). Set `AI_DEVTOOLS=1` locally only when you explicitly want `@ai-sdk/devtools` telemetry (kept opt-in because it writes `.devtools/generations.json` synchronously).

## Non-Negotiable Invariants

1. **Shared Supabase database — `studio_*` boundary**: This Supabase project is shared with the public website (`projects`, `clients`, `quotation_*`, `media`). **Never** alter, drop, or add triggers/policies to non-`studio_*` tables. All Studio schema objects belong in `public.studio_*` tables/RPCs or the `studio_private` schema.
2. **Auth & roles**: `src/proxy.ts` delegates session checks to `src/lib/supabase/proxy.ts`. API routes gate via `requireStudio()` in `src/lib/studio/server-data.ts`. Roles are `admin`, `estimator`, `viewer` in `public.studio_profiles`; self-signup is disabled after initial bootstrap (`studio_needs_bootstrap()`).
3. **Millimeters & cents everywhere**: `DesignDocument` (`schemaVersion: 1`, `system: "modular_exhibition"`, `units: "mm"`) uses **millimeters** for all dimensions and **integer cents** (`priceCents`, `unitCents`, `unitCostCents`) for all money values.
4. **Price book vs. per-job costing**: Job-level overrides, extras, and estimated `jobMaterials` live on the job (`costing` / `document.jobMaterials`) and must never mutate the shop's standing price book (`studio_materials`, `studio_price_items`, `studio_catalog_prices`).
5. **Production export gates**: Technical PDF (`/api/files/technical`) and DXF (`/api/files/dxf`) must reject designs with `hasBlockingIssues(production.issues)`. `pdfkit` and `svg-to-pdfkit` must stay in `serverExternalPackages` in `next.config.ts`.
6. **Vercel 300s timeout & Gemini tool schemas**: `/api/chat/route.ts` enforces `maxDuration = 300` with soft checkpoints and manual turn continuation (`src/lib/ai/turn-continuation.ts`). Keep LLM tool input Zod schemas unconstrained (no tight array min/max or numeric bounds that break Gemini constrained decoding) and run strict Zod validation inside `execute()`.
7. **Chat messages never shrink**: A DB trigger (`studio_chats_keep_messages`) prevents stale tabs from overwriting `studio_chats.messages` with a shorter array.

## Codebase Map & Subsystem Guides

Read the scoped `AGENTS.md` inside a directory before making non-trivial edits there:

| Area | Path | Key Entry Files | Deep Guide |
| :--- | :--- | :--- | :--- |
| **AI Pipeline & Skills** | `src/lib/ai/`, `src/app/api/chat/` | `skills.ts`, `route.ts`, `models.ts`, `turn-continuation.ts`, `inspect.ts` | `src/lib/ai/AGENTS.md` |
| **Geometry & Costing** | `src/lib/systems/` | `modular/schema.ts`, `modular/produce.ts`, `materials.ts`, `costing.ts`, `sections.ts` | `src/lib/systems/AGENTS.md` |
| **Cutting, DXF & PDFs** | `src/lib/production/`, `src/app/api/files/` | `cutting.ts`, `nest.ts`, `dxf.ts`, `technical-pdf.ts`, `pdf.ts`, `quotation.ts` | `src/lib/production/AGENTS.md` |
| **Database & Migrations** | `supabase/`, `src/lib/supabase/` | `supabase/migrations/*.sql`, `src/lib/studio/server-data.ts`, `src/lib/studio/cloud.ts` | `supabase/AGENTS.md` |
| **Workspace & Settings UI** | `src/components/workspace/`, `src/components/settings/` | `studio.tsx`, `chat-panel.tsx`, `viewport.tsx`, `cost-panel.tsx`, `check-panel.tsx` | `src/components/workspace/AGENTS.md` |
| **3D / Project Files** | `src/lib/files/` | `project-file.ts`, `import-model.ts`, `export-glb.ts`, `letter-geometry.ts` | — |
| **Blender Live Bridge** | `blender/`, `src/lib/blender/` | `blender/proink_bridge.py`, `src/lib/blender/bridge.ts`, `src/app/api/blender/route.ts` | — |
| **Archive / Past Quotes** | `src/lib/archive/`, `scripts/archive/` | `src/lib/archive/past-quotes.ts`, `src/app/api/archive/` | — |
| **Production Evals** | `evals/` | `evals/inspect.eval.ts`, `evals/cases/` | `evals/README.md` |

## Project Skills (`.agents/skills/`)

For repeatable workflows, load the matching skill in `.agents/skills/`:
- `studio-ai-skill` — editing/adding Studio AI skills, prompts, tools, turn continuation, or running evals.
- `supabase-studio-migration` — authoring safe `studio_*` migrations, RLS policies, and RPCs.
- `stand-production-pipeline` — modifying geometry, costing, CNC board cutting, DXF, or PDF generation.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
