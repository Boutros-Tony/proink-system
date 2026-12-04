"use client";

import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, PenLine } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { BrandMark } from "@/components/workspace/brand";

/** Sent when the user types a normal message instead of using the card. The model sees this; the card does not. */
export const ASK_USER_CHAT_NOTE = "The user replied in the chat instead.";

export type AskUserAnswer = {
  id: string;
  /** Labels of the chosen options, as the tool sent them. */
  selected: string[];
  custom?: string;
};

export type AskUserOutput = {
  answers: AskUserAnswer[];
  skipped?: boolean;
  note?: string;
};

type AskQuestion = {
  id: string;
  prompt: string;
  options: { id: string; label: string }[];
  allowMultiple: boolean;
};

type QuestionPart = {
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

const RECOMMENDED_SUFFIX = /\s*\(recommended\)\s*$/i;

/** Tool calls waiting for the user. The reply stays paused until each one has an output. */
export function openAskUserCallIds(messages: UIMessage[]) {
  const ids: string[] = [];
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts) {
      if (isToolUIPart(part) && getToolName(part) === "askUser" && part.state === "input-available") ids.push(part.toolCallId);
    }
  }
  return ids;
}

function parseQuestions(input: unknown): AskQuestion[] {
  if (!input || typeof input !== "object") return [];
  const raw = (input as { questions?: unknown }).questions;
  if (!Array.isArray(raw)) return [];
  const questions: AskQuestion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const question = item as { id?: unknown; prompt?: unknown; options?: unknown; allowMultiple?: unknown };
    if (typeof question.id !== "string" || typeof question.prompt !== "string" || !Array.isArray(question.options)) continue;
    const options: { id: string; label: string }[] = [];
    for (const option of question.options) {
      if (!option || typeof option !== "object") continue;
      const choice = option as { id?: unknown; label?: unknown };
      if (typeof choice.id !== "string" || typeof choice.label !== "string" || !choice.label.trim()) continue;
      options.push({ id: choice.id, label: choice.label });
    }
    if (options.length === 0) continue;
    questions.push({ id: question.id, prompt: question.prompt, options, allowMultiple: question.allowMultiple === true });
  }
  return questions;
}

function shownLabel(label: string) {
  const stripped = label.replace(RECOMMENDED_SUFFIX, "").trim();
  return stripped || label.trim();
}

function isRecommended(label: string) {
  return RECOMMENDED_SUFFIX.test(label);
}

function readOutput(output: unknown): AskUserOutput {
  if (!output || typeof output !== "object") return { answers: [] };
  const value = output as { answers?: unknown; skipped?: unknown; note?: unknown };
  const answers: AskUserAnswer[] = [];
  if (Array.isArray(value.answers)) {
    for (const item of value.answers) {
      if (!item || typeof item !== "object") continue;
      const answer = item as { id?: unknown; selected?: unknown; custom?: unknown };
      if (typeof answer.id !== "string") continue;
      const selected = Array.isArray(answer.selected) ? answer.selected.filter((label): label is string => typeof label === "string" && label.trim().length > 0) : [];
      const custom = typeof answer.custom === "string" && answer.custom.trim() ? answer.custom.trim() : undefined;
      answers.push({ id: answer.id, selected, ...(custom ? { custom } : {}) });
    }
  }
  return {
    answers,
    ...(value.skipped === true ? { skipped: true } : {}),
    ...(typeof value.note === "string" ? { note: value.note } : {}),
  };
}

type Draft = { selected: string[]; customOpen: boolean; custom: string };

function QuestionSummary({ input, output }: { input: unknown; output: unknown }) {
  const result = readOutput(output);
  if (result.note === ASK_USER_CHAT_NOTE) return <p className="text-[13px] leading-5 text-muted">Answered in the chat</p>;
  if (result.skipped && result.answers.length === 0) return <p className="text-[13px] leading-5 text-muted">Skipped questions</p>;
  const questions = parseQuestions(input);
  const lines = result.answers
    .map((answer) => {
      const prompt = questions.find((question) => question.id === answer.id)?.prompt;
      const chosen = [...answer.selected.map(shownLabel), answer.custom].filter((item): item is string => Boolean(item && item.trim()));
      if (!prompt || chosen.length === 0) return null;
      return { id: answer.id, prompt, answer: chosen.join(", ") };
    })
    .filter((line): line is { id: string; prompt: string; answer: string } => line !== null);
  if (lines.length === 0) return <p className="text-[13px] leading-5 text-muted">Skipped questions</p>;
  return (
    <div className="rounded-xl border border-line bg-raised/45 px-3.5 py-2">
      <ul className="divide-y divide-line/80">
        {lines.map((line) => (
          <li key={line.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5 first:pt-0 last:pb-0 text-[12.5px] leading-5">
            <span className="flex min-w-0 items-baseline gap-1.5 text-muted">
              <Check size={12} strokeWidth={2.5} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              <span>{line.prompt}</span>
            </span>
            <span className="font-semibold text-ink">{line.answer}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Interactive one-question-at-a-time card inspired by Claude, Antigravity, and Cursor.
 * Advances only when the user clicks Next (or presses Enter), never automatically on selection.
 */
export function QuestionCard({ part, onAnswer }: { part: QuestionPart; onAnswer: (output: AskUserOutput) => void | Promise<void> }) {
  const questions = part.state === "input-available" ? parseQuestions(part.input) : [];
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [step, setStep] = useState(0);
  const [sending, setSending] = useState(false);
  const sent = useRef(false);
  const customInputRef = useRef<HTMLInputElement>(null);
  const headingId = useId();

  if (part.state === "output-available") return <QuestionSummary input={part.input} output={part.output} />;
  if (part.state === "output-error") return <p className="text-[13px] leading-5 text-danger">{part.errorText || "This question failed."}</p>;
  if (part.state === "input-streaming") {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-line bg-panel px-3.5 py-2 text-[13px] text-muted shadow-soft">
        <BrandMark size={14} spinning />
        <span>Preparing questions…</span>
      </div>
    );
  }
  if (part.state !== "input-available") return null;

  const safeStep = questions.length > 0 ? Math.min(step, questions.length - 1) : 0;
  const activeQuestion = questions[safeStep];

  function draftFor(id: string): Draft {
    return drafts[id] ?? { selected: [], customOpen: false, custom: "" };
  }

  function isAnswered(question: AskQuestion) {
    const draft = draftFor(question.id);
    return draft.selected.length > 0 || (draft.customOpen && draft.custom.trim().length > 0);
  }

  const answeredCount = questions.filter(isAnswered).length;
  const complete = questions.length > 0 && answeredCount === questions.length;
  const isLast = safeStep >= questions.length - 1;

  function choose(question: AskQuestion, optionId: string) {
    if (sending) return;
    setDrafts((current) => {
      const draft = current[question.id] ?? { selected: [], customOpen: false, custom: "" };
      const on = draft.selected.includes(optionId);
      const selected = question.allowMultiple
        ? on
          ? draft.selected.filter((id) => id !== optionId)
          : [...draft.selected, optionId]
        : [optionId];
      const customOpen = question.allowMultiple ? draft.customOpen : false;
      const custom = question.allowMultiple ? draft.custom : "";
      return { ...current, [question.id]: { selected, customOpen, custom } };
    });
  }

  function toggleCustom(question: AskQuestion) {
    if (sending) return;
    const current = draftFor(question.id);
    const nextOpen = !current.customOpen;
    setDrafts((prev) => ({
      ...prev,
      [question.id]: {
        selected: !question.allowMultiple && nextOpen ? [] : current.selected,
        customOpen: nextOpen,
        custom: nextOpen ? current.custom : "",
      },
    }));
    if (nextOpen) {
      requestAnimationFrame(() => customInputRef.current?.focus());
    }
  }

  function setCustomText(question: AskQuestion, value: string) {
    setDrafts((prev) => {
      const current = prev[question.id] ?? { selected: [], customOpen: true, custom: "" };
      return {
        ...prev,
        [question.id]: {
          selected: !question.allowMultiple && value.trim().length > 0 ? [] : current.selected,
          customOpen: true,
          custom: value,
        },
      };
    });
  }

  function send(output: AskUserOutput) {
    if (sent.current) return;
    sent.current = true;
    setSending(true);
    void Promise.resolve(onAnswer(output)).catch(() => {
      sent.current = false;
      setSending(false);
    });
  }

  function submitAnswers() {
    if (!complete || sending) return;
    send({
      answers: questions.map((question) => {
        const draft = draftFor(question.id);
        const selected = question.options.filter((option) => draft.selected.includes(option.id)).map((option) => option.label);
        const custom = draft.customOpen ? draft.custom.trim() : "";
        return { id: question.id, selected, ...(custom ? { custom } : {}) };
      }),
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (sending || !activeQuestion) return;
    const inInput = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;

    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!isLast && isAnswered(activeQuestion)) {
        setStep(safeStep + 1);
      } else if (complete) {
        submitAnswers();
      }
      return;
    }

    if (inInput) return;

    if (/^[1-9]$/.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const idx = Number(event.key) - 1;
      if (idx < activeQuestion.options.length) {
        event.preventDefault();
        choose(activeQuestion, activeQuestion.options[idx].id);
      } else if (idx === activeQuestion.options.length) {
        event.preventDefault();
        toggleCustom(activeQuestion);
      }
    }
  }

  if (!activeQuestion) {
    return (
      <div className="rounded-xl border border-line bg-panel px-4 py-2.5 shadow-soft">
        <p className="text-[13px] leading-5 text-muted">These questions could not be read.</p>
      </div>
    );
  }

  const draft = draftFor(activeQuestion.id);
  const currentAnswered = isAnswered(activeQuestion);
  const progressPercent = questions.length > 0 ? Math.round(((safeStep + 1) / questions.length) * 100) : 100;

  return (
    <div
      className="animate-rise w-full overflow-hidden rounded-xl border border-line bg-panel shadow-soft"
      onKeyDown={onKeyDown}
    >
      {/* Compact top bar with thin progress line and right-aligned step counter */}
      {questions.length > 1 ? (
        <div>
          <div className="h-[2px] w-full bg-raised">
            <div
              className="h-full bg-accent transition-[width] duration-200 ease-out"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 border-b border-line bg-raised/35 px-4 py-1.5">
            <span className="text-[11.5px] font-medium text-muted">
              {answeredCount === questions.length
                ? "All answered"
                : `${answeredCount} of ${questions.length} answered`}
            </span>
            <div className="flex shrink-0 items-center gap-0.5">
              <span className="mr-1 font-mono text-[11.5px] font-medium text-muted tabular-nums">
                {safeStep + 1} / {questions.length}
              </span>
              <button
                type="button"
                aria-label="Previous question"
                disabled={safeStep === 0}
                onClick={() => setStep((current) => Math.max(0, current - 1))}
                className="flex h-5 w-5 items-center justify-center rounded text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-30"
              >
                <ChevronLeft size={14} strokeWidth={2.25} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Next question"
                disabled={isLast}
                onClick={() => setStep((current) => Math.min(questions.length - 1, current + 1))}
                className="flex h-5 w-5 items-center justify-center rounded text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-30"
              >
                <ChevronRight size={14} strokeWidth={2.25} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Focused active question — full width, compact height */}
      <div key={activeQuestion.id} className="px-4 py-3">
        <h3 id={headingId} className="text-[15px] leading-[1.4] font-semibold text-ink">
          {activeQuestion.prompt}
        </h3>
        {activeQuestion.allowMultiple ? (
          <p className="mt-0.5 text-[11.5px] leading-4 text-muted">Select one or more</p>
        ) : null}

        <div
          role={activeQuestion.allowMultiple ? "group" : "radiogroup"}
          aria-labelledby={headingId}
          className="mt-2 flex flex-col gap-1"
        >
          {activeQuestion.options.map((option, index) => {
            const on = draft.selected.includes(option.id);
            const recommended = isRecommended(option.label);
            return (
              <button
                key={option.id}
                type="button"
                role={activeQuestion.allowMultiple ? "checkbox" : "radio"}
                aria-checked={on}
                disabled={sending}
                onClick={() => choose(activeQuestion, option.id)}
                className={`group flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left text-[13.5px] leading-[1.35] transition-colors disabled:opacity-60 ${
                  on
                    ? "border-accent bg-accent-soft/65 text-ink"
                    : "border-line bg-panel text-ink hover:border-line-strong hover:bg-raised/55"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center font-mono text-[10.5px] font-semibold transition-colors ${
                    activeQuestion.allowMultiple ? "rounded" : "rounded-full"
                  } ${
                    on
                      ? "bg-accent text-on-accent"
                      : "bg-raised text-muted group-hover:bg-panel group-hover:text-ink"
                  }`}
                >
                  {on ? <Check size={10} strokeWidth={3} /> : index + 1}
                </span>
                <span className={`min-w-0 flex-1 text-ink ${on ? "font-semibold" : "font-medium"}`}>{shownLabel(option.label)}</span>
                {recommended ? (
                  <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                    Recommended
                  </span>
                ) : null}
              </button>
            );
          })}

          {/* Inline "Something else" option */}
          <div
            className={`rounded-lg border transition-colors ${
              draft.customOpen
                ? "border-accent bg-accent-soft/35"
                : "border-line bg-panel hover:border-line-strong hover:bg-raised/55"
            }`}
          >
            <button
              type="button"
              aria-pressed={draft.customOpen}
              disabled={sending}
              onClick={() => toggleCustom(activeQuestion)}
              className="flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left text-[13.5px] leading-[1.35] text-muted transition-colors hover:text-ink disabled:opacity-60"
            >
              <span
                aria-hidden="true"
                className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded text-[10.5px] font-semibold ${
                  draft.customOpen ? "bg-accent text-on-accent" : "bg-raised text-muted"
                }`}
              >
                <PenLine size={10} strokeWidth={2.25} />
              </span>
              <span className={draft.customOpen ? "font-medium text-ink" : ""}>Something else…</span>
            </button>
            {draft.customOpen ? (
              <div className="px-2.5 pb-2">
                <input
                  ref={customInputRef}
                  value={draft.custom}
                  disabled={sending}
                  onChange={(event) => setCustomText(activeQuestion, event.target.value)}
                  placeholder="Type your answer…"
                  aria-label={`Other answer for ${activeQuestion.prompt}`}
                  className="w-full rounded-md border border-accent-line bg-panel px-2.5 py-1.5 text-[13.5px] leading-5 font-normal text-ink outline-none placeholder:text-subtle focus:border-accent"
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Compact footer navigation & submit */}
      <div className="flex items-center justify-between gap-2 border-t border-line bg-raised/35 px-4 py-1.5">
        <div className="flex items-center gap-1">
          {safeStep > 0 ? (
            <button
              type="button"
              disabled={sending}
              onClick={() => setStep((current) => Math.max(0, current - 1))}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[12.5px] font-medium text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
            >
              <ArrowLeft size={12} strokeWidth={2.25} aria-hidden="true" />
              Back
            </button>
          ) : null}
          <button
            type="button"
            disabled={sending}
            onClick={() => send({ answers: [], skipped: true })}
            className="rounded-md px-2 py-1 text-[12.5px] font-medium text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
          >
            Skip
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {!isLast ? (
            <button
              type="button"
              disabled={!currentAnswered || sending}
              onClick={() => setStep(safeStep + 1)}
              className="flex items-center gap-1 rounded-full bg-accent px-3 py-1 text-[12.5px] font-semibold text-on-accent shadow-soft transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-raised disabled:text-subtle disabled:shadow-none"
            >
              Next
              <ArrowRight size={12} strokeWidth={2.5} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={submitAnswers}
              disabled={!complete || sending}
              className="flex items-center gap-1 rounded-full bg-accent px-3 py-1 text-[12.5px] font-semibold text-on-accent shadow-soft transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-raised disabled:text-subtle disabled:shadow-none"
            >
              {sending ? <BrandMark size={12} spinning /> : <Check size={12} strokeWidth={2.75} aria-hidden="true" />}
              {sending ? "Sending…" : questions.length > 1 ? `Submit (${questions.length})` : "Send"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
