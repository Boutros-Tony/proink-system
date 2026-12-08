# AI Pipeline & Studio Skills (`src/lib/ai/`)

This directory powers ProInk Studio's multi-provider AI workflow served mainly by `src/app/api/chat/route.ts`, plus companion endpoints (`src/app/api/inspect/route.ts`, `src/app/api/cost-review/route.ts`, `src/app/api/lessons/`, `src/app/api/chat/title/`, `src/app/api/chat/stop/`).

## The 6 Studio Skills (`skills.ts`)

| `SkillId` | Phase | Stored DB `mode` | Purpose & Prompt File |
| :--- | :--- | :--- | :--- |
| `pricing` | `quote` | `quote` | Fast quote & proforma from sizes/files (`price-prompt.ts`, `price-boards.ts`, `PRICE_TOOLS`) |
| `simulation` | `quote` | `image` | Photoreal stand render generation/editing (`image-prompt.ts`, `generate-stand-image.ts`, `image-edit.ts`, `IMAGE_TOOLS` / `SIMULATION_TOOLS`) |
| `cut_list` | `engineering` (step 1) | `design` | Exact mm elements & CNC board sheets (`quote-prompt.ts`, `CUT_LIST_TOOLS`) |
| `assemble` | `engineering` (step 2) | `design` | Place cut-list pieces in 3D, with parallel section workers for large booths (`assemble-prompt.ts`, `ASSEMBLE_ONLY_TOOLS`, `ASSEMBLE_PARALLEL_TOOLS`) |
| `check` | `engineering` (step 3) | `design` | Foreman production inspection & decisions before PDF/DXF (`check-prompt.ts`, `inspect-prompt.ts`, `inspect.ts`, `CHECK_TOOLS`) |
| `assistant` | `studio` | `quote` | Live read/write over clients, locations, old chats, quotations, and lessons (`assistant-prompt.ts`, `ASSISTANT_TOOLS`, `src/lib/studio/memory.ts`) |

- `storedModeForSkill()` maps the 6 skills onto the DB check constraint (`quote | design | image`) in `studio_chats.mode`. Do not write raw `SkillId` values to `studio_chats.mode` unless a migration updates the constraint.
- `workshopKnowledgeSection()` in `skills.ts` shares trade rules (`build-rules.ts`, `signage.ts`, `fixtures.ts`) between `pricing` and `cut_list`. Keep domain rules centralized there rather than duplicating across prompts.
- `nextSkillAction()` drives the guided next-step handoff buttons in the chat UI.

## Models, Effort & Spend (`models.ts`, `resolve-model.ts`, `spend.ts`)

- Supported providers: `openai`, `anthropic`, `google`. Catalog and defaults live in `models.ts`; provider availability is exposed by `src/app/api/providers/route.ts`.
- Effort levels (`EFFORTS`) and model resolution live in `resolve-model.ts`.
- Token/cost accounting lives in `spend.ts` and persists to `studio_ai_runs` via `src/lib/studio/ai-spend.ts`.

## Execution Safety & Timeouts (`route.ts`, `turn-continuation.ts`, `tool-gate.ts`)

- **Vercel 300s cap**: `export const maxDuration = 300`. Production limits in `turn-continuation.ts`:
  - `RUN_LIMIT_MS_PROD = 285_000` (hard abort so `run.save()` / `run.finish()` complete).
  - `SOFT_LIMIT_MS_PROD = 120_000` (checkpoint between steps).
  - `HEAVY_TOOL_LIMIT_MS_PROD = 60_000` (defer nested sub-calls like `assemble` / `inspect` to a fresh request).
  - `WORKER_BUDGET_MS_PROD = 180_000` (parallel assembly workers).
  - `MAX_CONTINUATIONS = 20`.
- **Metadata merge gotcha**: `continuationMetadata()` must explicitly emit `continue: false` when not continuing — AI SDK merges metadata into an existing assistant message and would otherwise keep a stale `continue` flag.
- **Dangling tool calls**: Always sanitize aborted/timed-out threads with `sanitizeDanglingToolCalls()` while leaving any trailing open `askUser` card intact.
- **Parallel tool gating**: `createToolGate()` / `runGated()` in `tool-gate.ts` serializes dependent calls inside a single model step (`assemble`, `inspect`, `arrangeParts`) without deadlocking.
- **Gemini constrained decoding**: Keep tool input schemas passed to the LLM unconstrained (avoid tight array `.min()`/`.max()` or numeric bounds that trigger "too many states for serving"). Validate strictly inside `execute()` with the domain Zod schemas.
- **AbortController timeouts**: Use `withCallTimeout()` in `route.ts` rather than `AbortSignal.any` (which has Node 20 socket-hang issues).
- **DevTools**: `enableDevtools()` in `devtools.ts` is strictly opt-in via `AI_DEVTOOLS=1` in development because `@ai-sdk/devtools` writes `.devtools/generations.json` synchronously on every step.

## Memory & Lessons (`learn-lessons.ts`, `src/lib/studio/memory.ts`)

- Shop-wide and client-specific lessons live in `studio_lessons`.
- `loadRelevantLessons()` and `loadActiveClientContext()` inject context into chat; `extractLessonsFromChat()` / `hasCorrectionSignal()` extract new lessons after corrections.

## Testing & Evals

- Unit tests: `npx vitest run src/lib/ai` (covers prompts, skills, turn continuation, tool gating, spend, titles, zoom, effort, pricing).
- Live inspection evals: `npm run eval` (see `evals/README.md`; override model via `EVAL_PROVIDER`, `EVAL_MODEL`, `EVAL_EFFORT`).
