# Workspace UI (`src/components/workspace/`)

Client-side ProInk Studio workbench mounted by `src/app/page.tsx` (Server Component that verifies Supabase auth + `studio_profiles`, detects configured AI providers, and passes `greetingSeed` and `account` to `Studio`).

## Architecture & State Flow

- **External stores (`useSyncExternalStore`)**: Instead of Redux/Context prop-drilling, live studio state lives in lightweight stores under `src/lib/studio/` with `get*`, `getServer*`, `set*`, and `subscribe*` functions to stay SSR/hydration-safe:
  - `local-booth.ts` — active `DesignDocument` + undo/redo (`undoBooth`, `redoBooth`).
  - `costing.ts` — active job's `Costing` (overrides, extras, review, quote meta).
  - `price-book.ts` — shop `PriceBook`.
  - `job.ts` — active job metadata (`title`, `sourceKind`, client, margin).
  - `selection.ts` — selected part/group IDs in 3D/editor.
  - `simulation.ts` — generated simulation image state.
  - `assets.ts` / `meshes.ts` — print artwork and imported 3D mesh buffers.
  - `cloud.ts` — Supabase persistence, lazy loading (`loadedWork`, `loadedMessages`), `JobLoadState`, and background cloud sync.
- **Lazy loading**: Sidebar rows load via `studio_list_chats()` with lightweight flags (`hasPrice`, `hasParts`, `hasWalls`, `assembled`, `partCount`). Full `document`/`costing`, chat messages, simulation signed URLs, and meshes load lazily when a job is opened.

## Key Components

| Component | Role |
| :--- | :--- |
| `studio.tsx` | Main shell orchestrating sidebar, chat panel, 3D viewport, edit/cost/check/cutting/quote/templates panels, and keyboard shortcuts. |
| `chat-panel.tsx` | `ChatProvider` / `ChatConversation` / `ChatList` using `@ai-sdk/react` `useChat` + `DefaultChatTransport`, skill picker (`SKILLS`), manual turn continuation (`canContinueTurn`), attachment uploads, and `@` mentions. |
| `question-card.tsx` | Interactive `askUser` tool UI (`openAskUserCallIds`). Must stay interactive while pending; do not trigger Continue while an `askUser` card is open. |
| `viewport.tsx` | Three.js / React Three Fiber 3D stand viewer & gizmo transforms (dynamically imported with SSR disabled where needed). |
| `edit-panel.tsx` & `editor-toolbar.tsx` | Part/group inspector, gizmo mode (`GizmoMode`), snapping (`DEFAULT_SNAP`), and direct geometry edits. |
| `cost-panel.tsx` & `quote-sections.tsx` | Job BOM, overrides, extras, margin, and client quotation sections. |
| `check-panel.tsx` | Validation errors & foreman production-check findings (accept/fix flow unlocking PDF/DXF exports). |
| `cutting-preview.tsx` & `preview.tsx` | Nested board SVG preview, technical drawings, simulation preview, and quotation preview. |
| `blender-link.tsx` | Optional connection indicator/controls for local Blender bridge (`blender/proink_bridge.py`). |
| `studio-modal.tsx` | In-workspace modal hosting Settings views (also available under `src/app/settings/*`). |

## UI Conventions & Gotchas

- Always pair `useSyncExternalStore` with a stable `getServer*` snapshot constant so React 19 hydration never loops or mismatches.
- Keep `studio.tsx` and `chat-panel.tsx` careful about memoization: `compileDesign()` and `produceDesign()` can be expensive on large booths—compute inside `useMemo` keyed on `document`/`priceBook`.
- Follow Next.js 16 / Tailwind v4 conventions (no legacy `tailwind.config.js`; theme tokens live in `src/app/globals.css`).
