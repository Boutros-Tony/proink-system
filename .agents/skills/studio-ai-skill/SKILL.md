---
name: studio-ai-skill
description: >-
  Workflow for adding, modifying, or debugging ProInk Studio AI skills, prompts,
  chat tools, turn continuation, or foreman inspection evals in src/lib/ai and
  src/app/api/chat/route.ts. Use when editing any of the 6 studio skills
  (pricing, simulation, cut_list, assemble, check, assistant), adding chat tools,
  changing model/effort handling, or running evals.
---

# ProInk Studio AI Skill & Chat Workflow

Use this runbook whenever modifying Studio AI skills, system prompts, chat tools, or inspection evals.

## 1. Locate the Right Files

- **Skill registry & handoffs**: `src/lib/ai/skills.ts` (`SKILL_IDS`, `SKILLS`, `storedModeForSkill`, `defaultSkillForJob`, `nextSkillAction`, `workshopKnowledgeSection`).
- **Per-skill prompts & tool lists**:
  - `pricing` → `src/lib/ai/price-prompt.ts`, `src/lib/ai/price-boards.ts`
  - `simulation` → `src/lib/ai/image-prompt.ts`, `src/lib/ai/generate-stand-image.ts`, `src/lib/ai/image-edit.ts`
  - `cut_list` → `src/lib/ai/quote-prompt.ts`
  - `assemble` → `src/lib/ai/assemble-prompt.ts`
  - `check` → `src/lib/ai/check-prompt.ts`, `src/lib/ai/inspect-prompt.ts`, `src/lib/ai/inspect.ts`
  - `assistant` → `src/lib/ai/assistant-prompt.ts`, `src/lib/studio/memory.ts`
- **Orchestrator**: `src/app/api/chat/route.ts` (streaming, tools, timeouts, continuation, persistence).
- **UI consumer**: `src/components/workspace/chat-panel.tsx`.

## 2. Check ProInk-Specific Rules Before Editing

1. **DB `mode` constraint**: `studio_chats.mode` only allows `'quote' | 'design' | 'image'`. If adding a new `SkillId`, map it in `storedModeForSkill()` in `src/lib/ai/skills.ts` (or ship a Supabase migration first).
2. **Shared workshop rules**: Trade rules shared by `pricing` and `cut_list` live in `workshopKnowledgeSection()` (`build-rules.ts`, `signage.ts`, `fixtures.ts`). Update them there instead of duplicating rules in both prompts.
3. **Gemini tool schema compatibility**: Keep Zod input schemas passed to LLM `tool({ inputSchema })` unconstrained (avoid tight `.min()`/`.max()` array or numeric bounds that break Gemini constrained decoding). Perform strict validation inside `execute()` using domain schemas from `src/lib/systems/`.
4. **Tool gating**: Any tool that mutates or depends on earlier mutations in the same step (`assemble`, `inspect`, `arrangeParts`) must run through `runGated()` (`src/lib/ai/tool-gate.ts`).
5. **Vercel 300s continuation**: Respect `SOFT_LIMIT_MS`, `HEAVY_TOOL_LIMIT_MS`, `RUN_LIMIT_MS`, and `continuationMetadata()` (`src/lib/ai/turn-continuation.ts`). Always emit `continue: false` when a turn finishes normally, and never break `sanitizeDanglingToolCalls()` or open `askUser` cards.
6. **Provider model changes**: Update `src/lib/ai/models.ts`, `src/lib/ai/resolve-model.ts`, and `src/lib/ai/spend.ts` together so spend tracking stays accurate.

## 3. Verify

1. Run targeted AI unit tests:
   ```bash
   npx vitest run src/lib/ai
   ```
2. If you touched `inspect.ts`, `inspect-prompt.ts`, or `check-prompt.ts`, run the live foreman eval suite (requires an API key in `.env.local` or `.env`; see `evals/README.md`):
   ```bash
   npm run eval
   ```
3. Run typecheck/lint if `route.ts` or `chat-panel.tsx` changed:
   ```bash
   npm run lint
   ```
