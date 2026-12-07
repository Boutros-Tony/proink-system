import { createEmptyDesign } from "../systems/modular/patch";
import type { DesignDocument } from "../systems/modular/schema";
import { DEFAULT_IMAGE_MODEL, DEFAULT_STUDIO_MODEL, DEFAULT_STUDIO_PROVIDER, type Effort, type ProviderId } from "../ai/models";
import { commitHistory, createHistory, redoHistory, undoHistory, type CommitOptions, type History } from "./history";

const serverBooth = createEmptyDesign();
let history: History<DesignDocument> = createHistory(serverBooth);
const boothListeners = new Set<() => void>();

export type HistoryState = { canUndo: boolean; canRedo: boolean };
const serverHistoryState: HistoryState = { canUndo: false, canRedo: false };
let historyState: HistoryState = serverHistoryState;

function publish() {
  const next = { canUndo: history.past.length > 0, canRedo: history.future.length > 0 };
  if (next.canUndo !== historyState.canUndo || next.canRedo !== historyState.canRedo) historyState = next;
  boothListeners.forEach((listener) => listener());
}

export function getBooth() {
  return history.present;
}

export function getServerBooth() {
  return serverBooth;
}

/** Save a new version of the design. Every call is one undo step unless `key` joins it to the previous one. */
export function setBooth(next: DesignDocument, options?: CommitOptions) {
  const updated = commitHistory(history, next, options);
  if (updated === history) return;
  history = updated;
  publish();
}

/** Open a saved design. This replaces the canvas and does not count as an edit, so undo stays inside the job. */
export function replaceBooth(next: DesignDocument) {
  history = createHistory(next);
  historyState = serverHistoryState;
  publish();
}

export function undoBooth() {
  const updated = undoHistory(history);
  if (updated === history) return;
  history = updated;
  publish();
}

export function redoBooth() {
  const updated = redoHistory(history);
  if (updated === history) return;
  history = updated;
  publish();
}

export function getHistoryState() {
  return historyState;
}

export function getServerHistoryState() {
  return serverHistoryState;
}

export function subscribeBooth(listener: () => void) {
  boothListeners.add(listener);
  return () => {
    boothListeners.delete(listener);
  };
}

export type StudioSettings = { provider: ProviderId; model: string; imageModel: string };

/** Studio is locked to Gemini 4 Neon + Nano Banana 2.1 with automatic per-skill effort. */
const fixedSettings: StudioSettings = {
  provider: DEFAULT_STUDIO_PROVIDER,
  model: DEFAULT_STUDIO_MODEL,
  imageModel: DEFAULT_IMAGE_MODEL,
};

export function getStudioSettings() {
  return fixedSettings;
}

export function getServerSettings() {
  return fixedSettings;
}

export function subscribeSettings(listener: () => void) {
  void listener;
  return () => {};
}

const defaultEffort: Effort = "medium";

export function getModelEffort(_provider: string, _model: string): Effort {
  void _provider;
  void _model;
  return defaultEffort;
}

export function getServerEffort() {
  return defaultEffort;
}

export function subscribeEffort(listener: () => void) {
  void listener;
  return () => {};
}
