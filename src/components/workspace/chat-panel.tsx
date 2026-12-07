"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from "ai";
import {
  AlertCircle,
  Aperture,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Box,
  Brain,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleSlash,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Inbox,
  ListChecks,
  ListFilter,
  Paperclip,
  Plus,
  Receipt,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { providerById, type ProviderId } from "@/lib/ai/models";
import { SKILLS, defaultSkillForJob, nextSkillAction, skillById, storedModeForSkill, type SkillId } from "@/lib/ai/skills";
import { BrandMark } from "@/components/workspace/brand";
import { ASK_USER_CHAT_NOTE, QuestionCard, openAskUserCallIds, type AskUserOutput } from "@/components/workspace/question-card";
import { ReplyText } from "@/components/workspace/reply-content";
import { Menu, useCloseMenu } from "@/components/workspace/menu";
import { ModelPicker } from "@/components/workspace/model-picker";
import { describeAssets, getAssets } from "@/lib/studio/assets";
import { formatCents } from "@/lib/format";
import { getCosting, getServerCosting, setCosting, subscribeCosting } from "@/lib/studio/costing";
import { sectionSchema } from "@/lib/systems/sections";
import {
  attachmentPaths,
  cancelScheduled,
  createJob,
  deleteJob,
  enterDraftJob,
  flushCloud,
  flushCloudInBackground,
  getActiveChatId,
  getActiveProjectId,
  getCloudError,
  getJobLoadState,
  getServerJobLoadState,
  loadChatState,
  loadProjectWork,
  openStudio,
  preloadAttachmentUrls,
  reloadJobWork,
  resolveAttachmentUrl,
  scheduleChatMeta,
  setActiveJob,
  showJob,
  showJobHeader,
  startCloudSync,
  stopChatRun,
  subscribeCloudError,
  subscribeJobLoadState,
  uploadAttachment,
  type SavedJob,
} from "@/lib/studio/cloud";
import { addClient, clientMarginFor, getClients, getServerClients, subscribeClients } from "@/lib/studio/clients";
import { getJob, getServerJob, setJob, subscribeJob } from "@/lib/studio/job";
import { ClientPicker, NO_CLIENT, type ChatClient } from "@/components/workspace/client-picker";
import { getServerSimulation, getSimulation, setSimulation, subscribeSimulation } from "@/lib/studio/simulation";
import { regionLine, type ImageRegion } from "@/lib/ai/image-edit";
import { extractTitleSignals } from "@/lib/ai/chat-title-context";
import { inspectionLine, withDuration } from "@/lib/ai/chat-timing";
import { findingIdsToAccept } from "@/lib/ai/kept-findings";
import { canContinueTurn, clearContinuationFlag } from "@/lib/ai/turn-continuation";
import { recordSpend } from "@/lib/studio/ai-spend";
import { blenderLinked, markPulled, pullDesign } from "@/lib/blender/client";
import { getBooth, getModelEffort, getServerBooth, getServerSettings, getStudioSettings, subscribeBooth, subscribeSettings } from "@/lib/studio/local-booth";
import { slimOutboundMessages } from "@/lib/studio/transcript";
import { describeSelection, mentionOptions, readMentions, type Mention, type MentionOption } from "@/lib/studio/mentions";
import { getSelection, getServerSelection, setSelection, subscribeSelection } from "@/lib/studio/selection";
import { addExtras, applyCostEdits, costEditSchema, designKey, extraLineSchema, replaceCutExtras, type Costing } from "@/lib/systems/costing";
import { acceptFinding } from "@/lib/systems/modular/review";
import { openDesignDocument, type DesignDocument } from "@/lib/systems/modular/schema";

type ToolOutput = {
  document?: unknown;
  error?: string;
  deferred?: boolean;
  issues?: Array<{ severity: string; message: string }>;
  ids?: string[];
  suggestions?: unknown;
  boards?: { name: string; boards: number; unit: string; size: string | null; totalCents: number }[];
  sections?: unknown;
  estimated?: number;
  totalCents?: number;
  missing?: string[];
  locked?: string[];
  image?: string;
  placed?: number;
  rejected?: { id: string; reason: string }[];
  waiting?: string[];
  check?: { overlaps?: string[]; floating?: string[] };
  edits?: unknown;
  done?: string[];
  inspection?: { findings?: { severity?: string }[] };
  ms?: number;
};

/** Synthetic id for an unsaved local New Chat draft (never written to Supabase until the first prompt/file/edit). */
export const DRAFT_CHAT_ID = "__draft__";

type Thread = {
  id: string;
  projectId: string;
  title: string;
  skill: SkillId;
  clientName: string;
  updatedAt: string;
  hasPrice: boolean;
  hasSimulation: boolean;
  simulationPath: string | null;
  partCount: number;
};

/** Stored chat mode in Supabase (kept compatible with the DB check constraint). */
export type ChatMode = "design" | "quote" | "image";

/** Legacy mode string sent alongside `skill` for backward compatibility. */
function sentLegacyMode(skill: SkillId): "price" | "quote" | "image" {
  if (skill === "pricing" || skill === "assistant") return "price";
  if (skill === "simulation") return "image";
  return "quote";
}

/** Default prompt when a user attaches files without typing text, matched to the active skill. */
function defaultAttachmentPrompt(skill: SkillId): string {
  switch (skill) {
    case "pricing":
      return "Read the attached file and price the job. Ask if a size or a material is missing.";
    case "cut_list":
      return "Read the attached file. List the workshop elements with their exact millimeter sizes and materials, and update the job costs.";
    case "assemble":
      return ASSEMBLE_MESSAGE;
    case "check":
      return "Run the production check on the stand and ask me about any findings to decide.";
    case "simulation":
      return "Generate a photoreal stand simulation based on the attached reference.";
    case "assistant":
      return "Check the attached file and tell me how it relates to our clients or past chats.";
  }
}

/** Latest active skill for automatic resends (askUser answers and time-checkpoint continuations). */
let requestSkill: SkillId = "pricing";

function lastAssistantStep(messages: UIMessage[]) {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return [];
  const start = last.parts.reduce((index, part, partIndex) => (part.type === "step-start" ? partIndex : index), -1);
  return last.parts.slice(start + 1);
}

/** True once askUser in the current step has an answer. Server tools finishing a step do not count. */
function lastStepResolvedAskUser(messages: UIMessage[]) {
  return lastAssistantStep(messages).some((part) => isToolUIPart(part) && getToolName(part) === "askUser" && part.state === "output-available");
}

/** The composer already sent the user's words, so the paused question must not start a second request. */
function userRepliedInChat(messages: UIMessage[]) {
  return lastAssistantStep(messages).some((part) => {
    if (!isToolUIPart(part) || getToolName(part) !== "askUser" || part.state !== "output-available") return false;
    const output = part.output as { note?: unknown } | undefined;
    return output?.note === ASK_USER_CHAT_NOTE;
  });
}

/** Panels the chat can point to after it fills them in. */
export type ChatPanel = "edit" | "cost" | "simulation" | "checks";

type Attachment = { id: string; file: File };

const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const ACCEPT = "image/*,application/pdf";

/** Tools that return the changed document. Each one is one undo step in the editor. */
const DOCUMENT_TOOLS: Record<string, { working: string; done: string; panel?: ChatPanel }> = {
  addElements: { working: "Listing elements…", done: "Elements added", panel: "edit" },
  applyDesignPatch: { working: "Drawing…", done: "Drawing updated" },
  addParts: { working: "Adding pieces…", done: "Pieces added" },
  updateParts: { working: "Updating pieces…", done: "Pieces updated" },
  moveParts: { working: "Moving pieces…", done: "Pieces moved" },
  arrangeParts: { working: "Assembling the stand…", done: "Stand assembled" },
  assembleSections: { working: "Assembling sections in parallel…", done: "Stand assembled" },
  assemble: { working: "Assembling the stand…", done: "Stand assembled" },
  removeParts: { working: "Removing pieces…", done: "Pieces removed" },
  applyTemplate: { working: "Applying template…", done: "Template applied" },
  blenderPython: { working: "Drawing in Blender…", done: "Drawn in Blender" },
  blenderLook: { working: "Looking at the drawing…", done: "Checked the drawing" },
  inspect: { working: "Running the production check…", done: "Production check" },
  addJobMaterial: { working: "Adding a material…", done: "Material added" },
};

/** What the user sees in the chat when they press Assemble stand. The instructions are in the system prompt. */
const ASSEMBLE_MESSAGE = "Assemble the stand from the priced pieces.";
/** How often a chat whose reply runs on the server checks for the next stored step. */
const BACKGROUND_POLL_MS = 2000;

type PendingSubmission = {
  text: string;
  files: { id: string; name: string; mediaType: string; size?: number; file: File }[];
  mentions: Mention[];
  phase: "preparing" | "uploading" | "sending" | "continuing";
};

type ChatContextValue = {
  threads: Thread[];
  activeId: string;
  activeTitle: string;
  messages: UIMessage[];
  text: string;
  setText: (value: string) => void;
  skill: SkillId;
  setSkill: (skill: SkillId) => void;
  /** Switch to a skill in the current chat and immediately send a prompt under that skill. */
  runSkill: (skill: SkillId, prompt: string) => Promise<void>;
  attachments: Attachment[];
  attachError: string | null;
  addFiles: (files: File[]) => void;
  removeFile: (id: string) => void;
  openPanel: (panel: ChatPanel) => void;
  busy: boolean;
  /** True during pre-send work (creating a new chat, uploading attachments, or preparing a send). */
  submitting: boolean;
  /** Optimistic user submission shown immediately while pre-send work completes. */
  pendingSubmission: PendingSubmission | null;
  /** True when the trailing assistant message paused at a server checkpoint and can be resumed by the user. */
  canContinue: boolean;
  /** Resume a paused assistant reply on the same message when the user clicks Continue. */
  continueReply: () => Promise<void>;
  /** Hide the Continue prompt for the current paused assistant message. */
  dismissContinue: () => void;
  /** Stop the reply in progress. Changes already applied stay. */
  stop: () => void;
  /** The last reply was stopped by the user. */
  stopped: boolean;
  /** Assemble stand is running. */
  assembling: boolean;
  /** An askUser card is on screen, including while the last chunks of the reply are still arriving. */
  questionOpen: boolean;
  /** This tab is streaming a reply. Background work on the server is `busy` without this. */
  replying: boolean;
  /** True as soon as the composer can accept input (immediate for local New Chat draft). */
  ready: boolean;
  /** True once the sidebar list of past chats has finished loading from Supabase. */
  threadsLoaded: boolean;
  /** True while fetching the text transcript of a clicked conversation. */
  opening: boolean;
  /** Lightweight summary metadata for the active saved thread (available immediately, even before Stage 2 work loads). */
  activeSimulationPath: string | null;
  activeHasPrice: boolean;
  activeHasSimulation: boolean;
  activePartCount: number;
  /** Materialize a local draft New Chat into a real DB project/chat on demand (e.g. before template/model/quote save). */
  ensureJob: (options?: { title?: string; skill?: SkillId }) => Promise<void>;
  error: Error | undefined;
  providerReady: boolean;
  /** The Google image key is set, so a simulation can be generated or edited. */
  imageReady: boolean;
  /** Providers have been checked and the Google image key is missing. */
  imageKeyMissing: boolean;
  provider: ProviderId;
  model: string;
  openThread: (id: string) => void;
  newChat: (initialClient?: ChatClient) => void;
  sceneEmpty: boolean;
  deleteChat: (id: string) => Promise<void>;
  submit: (event?: FormEvent) => Promise<void>;
  onComposerKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Ask the image model to change the current simulation, optionally only inside a selected area. */
  requestSimulationEdit: (edit: { instruction: string; region: ImageRegion; baseImage: string; references: { name: string; url: string }[] }) => Promise<void>;
  /** Arrange the priced pieces into a stand. This is the only step that spends a drawing request. */
  assembleStand: () => Promise<void>;
  /** Record the user's answer to a paused askUser question. The chat continues on its own. */
  answerQuestion: (toolCallId: string, output: AskUserOutput) => Promise<void>;
};

const ChatContext = createContext<ChatContextValue | null>(null);

/** The latest stand simulation in this chat, and whether one is still being made. */
export function readSimulation(messages: UIMessage[]) {
  let image: string | null = null;
  let error: string | null = null;
  let pending = false;
  for (const message of messages) {
    for (const part of message.parts) {
      if (!isToolUIPart(part) || getToolName(part) !== "generateStandImage") continue;
      if (part.state !== "output-available") {
        pending = true;
        continue;
      }
      pending = false;
      const output = part.output as ToolOutput;
      const picture = typeof output.image === "string" ? output.image : "";
      const usable = picture.startsWith("data:") || picture.startsWith("http://") || picture.startsWith("https://");
      if (usable) {
        image = picture;
        error = null;
      } else if (output.error) {
        image = null;
        error = output.error;
      }
    }
  }
  return { image, error, pending };
}

export function useChatStudio() {
  const value = useContext(ChatContext);
  if (!value) throw new Error("Chat panels must render inside ChatProvider.");
  return value;
}

export function ChatProvider({
  children,
  onDocument,
  onFocus,
  onOpenPanel,
  onNewChat,
  sceneEmpty,
  initialProviders,
}: {
  children: ReactNode;
  onDocument: (document: DesignDocument) => void;
  onFocus: () => void;
  onOpenPanel: (panel: ChatPanel) => void;
  onNewChat?: () => void;
  sceneEmpty: boolean;
  initialProviders?: Record<string, boolean>;
}) {
  const settings = useSyncExternalStore(subscribeSettings, getStudioSettings, getServerSettings);
  const [available, setAvailable] = useState<Record<string, boolean>>(() => initialProviders ?? {});
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeId, setActiveId] = useState<string>(DRAFT_CHAT_ID);
  const [draftSkill, setDraftSkill] = useState<SkillId>("pricing");
  // Composer is ready immediately as a local draft; only the sidebar list loads asynchronously.
  const ready = true;
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  const [opening, setOpening] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [pendingSubmission, setPendingSubmission] = useState<PendingSubmission | null>(null);
  const [dismissedContinueIds, setDismissedContinueIds] = useState<ReadonlySet<string>>(() => new Set());
  const [cloudError, setCloudError] = useState<string | null>(null);
  const savedError = useSyncExternalStore(subscribeCloudError, getCloudError, () => null);
  const applied = useRef(new Set<string>());
  const jobs = useRef<SavedJob[]>([]);
  const loadedFor = useRef(null as string | null);
  /** Monotonic counter so clicking a second chat cancels any older in-flight openThread. */
  const openSeqRef = useRef(0);
  /** Synchronous lock preventing double submits while pre-send work (job creation / file uploads) runs. */
  const submittingRef = useRef(false);
  /** In-flight Stage 2 project work fetch for the active chat; awaited before sending a prompt so document/costing are never stale. */
  const workLoadRef = useRef<{ chatId: string; promise: Promise<void> } | null>(null);
  /** Deduplicates concurrent materialization of a local draft into a real DB job. */
  const creatingDraftRef = useRef<Promise<SavedJob> | null>(null);
  /** Last saved chat metadata per chatId so opening/switching a chat never triggers redundant DB writes. */
  const savedMetaRef = useRef(new Map<string, { title: string; mode: ChatMode }>());
  /** Chats that already have a finalized title (loaded existing chats or newly auto-titled chats). */
  const titledChatsRef = useRef(new Set<string>());
  /** Set while the tab lets go of a reply to open another chat, so that is not shown as a stop. */
  const detaching = useRef(false);
  const readyRef = useRef(true);
  const skillRef = useRef<SkillId>("pricing");
  const { provider, model } = settings;
  const isDraft = activeId === DRAFT_CHAT_ID;
  const activeThread = isDraft ? undefined : threads.find((thread) => thread.id === activeId);
  const skill: SkillId = isDraft ? draftSkill : (activeThread?.skill ?? "pricing");

  const transport = useMemo(
    () =>
      new DefaultChatTransport<UIMessage>({
        api: "/api/chat",
        // Each turn would otherwise resend every picture and drawing. The screen keeps them; this post does not.
        prepareSendMessagesRequest: ({ id, messages, body, headers, credentials, api, trigger, messageId }) => ({
          api,
          headers,
          credentials,
          body: {
            ...body,
            id,
            messages: slimOutboundMessages(messages, storedPaths(body)),
            trigger,
            messageId,
          },
        }),
        body: () => {
          const current = getStudioSettings();
          return {
            document: getBooth(),
            blender: blenderLinked(),
            selection: getSelection(),
            assets: describeAssets(getAssets()),
            costing: getCosting(),
            marginPercent: getJob().margin,
            projectId: getActiveProjectId(),
            chatId: getActiveChatId(),
            files: attachmentPaths(),
            sourceKind: getJob().sourceKind,
            provider: current.provider,
            model: current.model,
            effort: getModelEffort(current.provider, current.model),
            imageModel: current.imageModel,
            skill: requestSkill,
            mode: sentLegacyMode(requestSkill),
          };
        },
      }),
    [],
  );

  const onOpenPanelRef = useRef(onOpenPanel);
  useLayoutEffect(() => {
    onOpenPanelRef.current = onOpenPanel;
  });

  const applyToolOutputs = useMemo(
    () => (history: UIMessage[]) => {
      let next: DesignDocument | null = null;
      // The Price panel opens for a priced change only. Drawing and assembly keep the 3D view in front.
      let repriced = false;
      const costChanges: Array<(costing: Costing) => Costing> = [];
      for (const message of history) {
        for (const part of message.parts) {
          if (!isToolUIPart(part) || part.state !== "output-available") continue;
          const name = getToolName(part);
          if (name === "generateStandImage") {
            if (applied.current.has(part.toolCallId)) continue;
            applied.current.add(part.toolCallId);
            const output = part.output as ToolOutput;
            if (typeof output.image === "string" && output.image.startsWith("data:")) {
              setSimulation(output.image);
              onOpenPanelRef.current("simulation");
            }
            recordSpend(output);
            continue;
          }
          if (name !== "suggestCosts" && name !== "editCosts" && name !== "groupSections" && name !== "priceBoards" && name !== "nameItems" && !(name in DOCUMENT_TOOLS)) continue;
          if (applied.current.has(part.toolCallId)) continue;
          applied.current.add(part.toolCallId);
          const output = part.output as ToolOutput;
          if (output.deferred) continue;
          if (name === "groupSections" || name === "nameItems") {
            const grouped = sectionSchema.array().safeParse(output.sections);
            if (grouped.success) setCosting({ ...getCosting(), sections: grouped.data });
            const moved = openDesignDocument(output.document);
            if (moved.status === "ready") next = moved.document;
            continue;
          }
          if (name === "priceBoards") {
            const lines = extraLineSchema.array().safeParse(output.suggestions);
            if (lines.success) costChanges.push((costing) => replaceCutExtras(costing, lines.data));
            const moved = openDesignDocument(output.document);
            if (moved.status === "ready") next = moved.document;
            continue;
          }
          if (name === "suggestCosts") {
            const lines = extraLineSchema.array().safeParse(output.suggestions);
            if (lines.success && lines.data.length > 0) costChanges.push((costing) => addExtras(costing, lines.data));
            const moved = openDesignDocument(output.document);
            if (moved.status === "ready") next = moved.document;
            continue;
          }
          if (name === "editCosts") {
            const edits = costEditSchema.array().safeParse(output.edits);
            if (edits.success && edits.data.length > 0) costChanges.push((costing) => applyCostEdits(costing, edits.data));
            continue;
          }
          const opened = openDesignDocument(output.document);
          if (opened.status === "ready") {
            next = opened.document;
            const edits = costEditSchema.array().safeParse(output.edits);
            if (edits.success && edits.data.length > 0) costChanges.push((costing) => applyCostEdits(costing, edits.data));
            if (name === "inspect") {
              recordSpend(output);
              onOpenPanelRef.current("checks");
            } else if (name === "assemble" || name === "assembleSections") {
              recordSpend(output);
            } else if (name === "addJobMaterial" || (skillRef.current === "cut_list" && name !== "arrangeParts" && name !== "assemble" && name !== "assembleSections")) {
              repriced = true;
            }
          }
        }
      }
      if (next) {
        onDocument(next);
        const id = getActiveChatId();
        jobs.current = jobs.current.map((job) => (job.chatId === id ? { ...job, document: next } : job));
        if (repriced) onOpenPanelRef.current("cost");
      }
      if (costChanges.length > 0) {
        setCosting(costChanges.reduce((costing, change) => change(costing), getCosting()));
        onOpenPanelRef.current("cost");
      }
    },
    [onDocument],
  );

  /** Generate a crisp short title once in the background after the first reply finishes, without blocking or surfacing errors. */
  async function requestAutoTitle(targetChatId: string, targetProjectId: string, history: UIMessage[]) {
    if (titledChatsRef.current.has(targetChatId)) return;
    const signals = extractTitleSignals(history, {
      clientName: getJob().client.name,
      partNames: getBooth().parts.slice(0, 10).map((part) => part.name),
      mode: storedModeForSkill(skillRef.current),
    });
    if (signals.userTexts.length === 0 && signals.assistantTexts.length === 0 && signals.filenames.length === 0) return;
    titledChatsRef.current.add(targetChatId);
    try {
      const response = await fetch("/api/chat/title", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: targetChatId, projectId: targetProjectId, signals }),
      });
      if (!response.ok) return;
      const payload = (await response.json().catch(() => null)) as { title?: unknown; spend?: unknown } | null;
      if (!payload) return;
      recordSpend(payload);
      const nextTitle = typeof payload.title === "string" ? payload.title.trim() : "";
      if (!nextTitle) return;
      const prevMeta = savedMetaRef.current.get(targetChatId);
      savedMetaRef.current.set(targetChatId, { title: nextTitle, mode: prevMeta?.mode ?? storedModeForSkill(skillRef.current) });
      jobs.current = jobs.current.map((job) => (job.chatId === targetChatId ? { ...job, title: nextTitle } : job));
      setThreads((current) => current.map((thread) => (thread.id === targetChatId ? { ...thread, title: nextTitle } : thread)));
    } catch {
      // Non-critical background enhancement: keep the placeholder title silently.
    }
  }

  const { messages, sendMessage, status, error, setMessages, clearError, stop, addToolOutput } = useChat({
    transport,
    // Continues only after the user explicitly submits/skips an askUser card. Time-checkpoint continuations wait for the user's Continue click.
    sendAutomaticallyWhen: ({ messages: history }) =>
      lastAssistantMessageIsCompleteWithToolCalls({ messages: history }) && lastStepResolvedAskUser(history) && !userRepliedInChat(history),
    // The server stores the turn as it streams, so nothing is saved from here.
    onFinish: ({ message, messages: history, isAbort }) => {
      // Apply finished tool outputs synchronously so subsequent reads see the latest booth/costing.
      applyToolOutputs(history);
      recordSpend(message.metadata);
      if (isAbort && !detaching.current) setStopped(true);
      detaching.current = false;
      if (!isAbort) {
        const targetChatId = getActiveChatId();
        const targetProjectId = getActiveProjectId();
        if (targetChatId && targetProjectId && !titledChatsRef.current.has(targetChatId)) {
          void requestAutoTitle(targetChatId, targetProjectId, history);
        }
      }
    },
  });
  useLayoutEffect(() => {
    readyRef.current = ready;
    // An image edit from the Simulation pane does not overwrite requestSkill, so resends stay on the open skill.
    skillRef.current = skill;
    requestSkill = skill;
  });

  function markApplied(history: UIMessage[]) {
    for (const message of history) {
      for (const part of message.parts) {
        if (isToolUIPart(part) && part.state === "output-available") applied.current.add(part.toolCallId);
      }
    }
  }

  const providerReady = available[provider] === true;
  const providersLoaded = "google" in available;
  const imageReady = available.google === true;
  const imageKeyMissing = providersLoaded && !imageReady;
  /** The open chat has a reply running on the server that this tab is not streaming: after a reload, or after Stop until the server ends. */
  const [background, setBackground] = useState(false);
  const submitting = pendingSubmission !== null;
  const busy = status === "submitted" || status === "streaming" || background || submitting;
  const trailingMessageId = messages.at(-1)?.id ?? null;
  const canContinue =
    status === "ready" &&
    !background &&
    !submitting &&
    !stopped &&
    canContinueTurn(messages) &&
    !(trailingMessageId && dismissedContinueIds.has(trailingMessageId));

  // Follow a reply running on the server: show each stored step, and the drawing and costs it saved.
  useEffect(() => {
    if (!background || !activeId) return;
    const id = activeId;
    let live = true;
    let seen = "";
    const poll = async () => {
      const state = await loadChatState(id);
      if (!live || !state) return;
      const stamp = `${state.messages.length}:${JSON.stringify(state.messages.at(-1) ?? null).length}`;
      if (stamp !== seen) {
        seen = stamp;
        for (const message of state.messages) {
          for (const part of message.parts) {
            if (isToolUIPart(part) && part.state === "output-available") applied.current.add(part.toolCallId);
          }
        }
        setMessages(state.messages);
        void reloadJobWork();
      }
      if (!state.running) {
        setBackground(false);
        void reloadJobWork();
        const targetProjectId = getActiveProjectId();
        if (targetProjectId && !titledChatsRef.current.has(id) && state.messages.length >= 2) {
          void requestAutoTitle(id, targetProjectId, state.messages);
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), BACKGROUND_POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [background, activeId, setMessages]);

  useEffect(() => {
    if (initialProviders && Object.keys(initialProviders).length > 0) return;
    void fetch("/api/providers")
      .then((response) => response.json())
      .then((payload: { available?: Record<string, boolean> }) => setAvailable(payload.available ?? {}))
      .catch(() => setAvailable({}));
  }, [initialProviders]);

  useEffect(() => {
    startCloudSync();
    // Start in an instant local draft New Chat (zero DB writes until first prompt/file/edit).
    enterDraftJob({ client: NO_CLIENT, margin: 20, sourceKind: "description" });
    let cancel = false;
    void openStudio()
      .then((loaded) => {
        if (cancel) return;
        for (const job of loaded) {
          savedMetaRef.current.set(job.chatId, { title: job.title, mode: job.mode });
          titledChatsRef.current.add(job.chatId);
        }
        // Preserve any job created during this visit while the sidebar list was still loading.
        const existingIds = new Set(jobs.current.map((job) => job.chatId));
        const merged = [...jobs.current, ...loaded.filter((job) => !existingIds.has(job.chatId))];
        jobs.current = merged;
        setThreads(merged.map(threadFrom));
        setThreadsLoaded(true);
      })
      .catch((error: unknown) => {
        if (!cancel) {
          const raw = error instanceof Error ? error.message : "The jobs could not be loaded.";
          setCloudError(raw.length > 300 || raw.trimStart().startsWith("[{") ? "The jobs could not be loaded (response was interrupted). Refresh to try again." : raw);
          setThreadsLoaded(true);
        }
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    const saveNow = () => {
      if (readyRef.current) void flushCloud();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") saveNow();
    };
    window.addEventListener("pagehide", saveNow);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", saveNow);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);

  useEffect(() => {
    if (!ready || isDraft || loadedFor.current === activeId) {
      if (loadedFor.current === activeId) loadedFor.current = null;
      return;
    }
    jobs.current = jobs.current.map((job) =>
      job.chatId === activeId
        ? {
            ...job,
            messages,
            loadedMessages: true,
            ...(job.loadedWork ? { document: getBooth(), costing: getCosting() } : {}),
          }
        : job,
    );
  }, [messages, activeId, isDraft, ready]);

  const activeTitle = activeThread?.title;
  useEffect(() => {
    if (!ready || isDraft || !activeId || !activeTitle) return;
    const mode = storedModeForSkill(skill);
    const prev = savedMetaRef.current.get(activeId);
    if (prev && prev.title === activeTitle && prev.mode === mode) return;
    const patch: { title?: string; mode?: ChatMode } = {};
    if (!prev || prev.title !== activeTitle) patch.title = activeTitle;
    if (!prev || prev.mode !== mode) patch.mode = mode;
    savedMetaRef.current.set(activeId, { title: activeTitle, mode });
    if (Object.keys(patch).length > 0) scheduleChatMeta(activeId, patch);
  }, [ready, isDraft, activeId, activeTitle, skill]);

  useEffect(() => {
    applyToolOutputs(messages);
  }, [messages, applyToolOutputs]);

  function rememberCurrent() {
    if (isDraft || !activeId) return;
    const currentJob = getJob();
    jobs.current = jobs.current.map((job) =>
      job.chatId === activeId
        ? {
            ...job,
            messages,
            ...(job.loadedWork ? { document: getBooth(), costing: getCosting() } : {}),
            clientId: currentJob.client.id,
            clientName: currentJob.client.name,
            title: threads.find((thread) => thread.id === activeId)?.title ?? job.title,
            mode: storedModeForSkill(skill),
          }
        : job,
    );
    setThreads((current) =>
      current.map((thread) => (thread.id === activeId ? { ...thread, clientName: currentJob.client.name } : thread)),
    );
  }

  /** Leave the open chat without blocking on network flushes. A reply still running keeps going on the server. */
  function leaveCurrent() {
    submittingRef.current = false;
    setPendingSubmission(null);
    setBackground(false);
    if (status === "submitted" || status === "streaming") {
      detaching.current = true;
      void stop();
    }
    rememberCurrent();
    flushCloudInBackground();
  }

  async function openThread(id: string) {
    onFocus();
    if (id === activeId) return;
    const seq = ++openSeqRef.current;
    leaveCurrent();
    const cached = jobs.current.find((job) => job.chatId === id);
    if (!cached) {
      setOpening(false);
      return;
    }

    setStopped(false);
    clearError();
    setActiveId(id);
    showJobHeader(cached);

    // Kick off Stage 1 (slim chat text) and Stage 2 (document, costing, simulation_path) in parallel.
    const chatPromise = loadChatState(id);
    const workPromise = loadProjectWork(cached.projectId);

    const workTask = (async () => {
      const work = await workPromise;
      if (!work) {
        if (openSeqRef.current === seq) {
          // Even if the fetch failed, clear loading indicator so UI doesn't spin forever.
          const currentCached = jobs.current.find((job) => job.chatId === id);
          if (currentCached) showJob(currentCached);
        }
        return;
      }
      const hasParts = work.document.parts.length > 0;
      const hasWalls = work.document.walls.some((wall) => wall.bays.length > 0);
      const hasPrice = work.costing.extras.length > 0 || hasParts || hasWalls;
      let updated: SavedJob | null = null;
      jobs.current = jobs.current.map((job) => {
        if (job.chatId !== id) return job;
        updated = {
          ...job,
          document: work.document,
          costing: work.costing,
          simulationPath: work.simulationPath,
          clientId: work.clientId,
          clientName: work.clientName,
          sourceKind: work.sourceKind,
          margin: work.margin,
          hasPrice,
          hasParts,
          hasWalls,
          assembled: Boolean(work.document.assembled),
          partCount: work.document.parts.length,
          loadedWork: true,
        };
        return updated;
      });
      if (!updated) return;
      const refreshed: SavedJob = updated;
      const nextThread = threadFrom(refreshed);
      savedMetaRef.current.set(id, { title: nextThread.title, mode: storedModeForSkill(nextThread.skill) });
      setThreads((current) => current.map((thread) => (thread.id === id ? nextThread : thread)));
      if (openSeqRef.current !== seq) return;
      showJob(refreshed);
    })();
    workLoadRef.current = { chatId: id, promise: workTask };

    // If messages are already cached in memory from earlier this session, paint them immediately (0 ms) and quietly revalidate.
    if (cached.loadedMessages) {
      markApplied(cached.messages);
      loadedFor.current = id;
      setMessages(cached.messages);
      setBackground(cached.running);
      setOpening(false);
      void preloadAttachmentUrls(extractImageAttachmentUrls(cached.messages));
      void chatPromise.then((state) => {
        if (openSeqRef.current !== seq || !state) return;
        const changed =
          state.messages.length !== cached.messages.length ||
          JSON.stringify(state.messages.at(-1) ?? null).length !== JSON.stringify(cached.messages.at(-1) ?? null).length;
        jobs.current = jobs.current.map((job) =>
          job.chatId === id ? { ...job, messages: state.messages, running: state.running, loadedMessages: true } : job,
        );
        if (changed) {
          markApplied(state.messages);
          loadedFor.current = id;
          setMessages(state.messages);
          void preloadAttachmentUrls(extractImageAttachmentUrls(state.messages));
        }
        setBackground(state.running);
      });
      return;
    }

    // First time opening this chat: show lightweight loader ONLY while Stage 1 slim messages download.
    setOpening(true);
    const state = await chatPromise;
    if (openSeqRef.current !== seq) return;
    const nextMessages = state ? state.messages : cached.messages;
    const nextRunning = state ? state.running : cached.running;
    jobs.current = jobs.current.map((job) =>
      job.chatId === id ? { ...job, messages: nextMessages, running: nextRunning, loadedMessages: true } : job,
    );
    markApplied(nextMessages);
    loadedFor.current = id;
    setMessages(nextMessages);
    setBackground(nextRunning);
    setOpening(false);
    void preloadAttachmentUrls(extractImageAttachmentUrls(nextMessages));
  }

  function newChat(initialClient?: ChatClient) {
    openSeqRef.current += 1;
    workLoadRef.current = null;
    leaveCurrent();
    const targetClient = initialClient ?? NO_CLIENT;
    enterDraftJob({ client: targetClient, margin: clientMarginFor(targetClient), sourceKind: "description" });
    setOpening(false);
    setStopped(false);
    setDraftSkill("pricing");
    loadedFor.current = DRAFT_CHAT_ID;
    setActiveId(DRAFT_CHAT_ID);
    setMessages([]);
    setText("");
    setAttachments([]);
    setAttachError(null);
    clearError();
    onNewChat?.();
    onFocus();
  }

  async function deleteChat(id: string) {
    const target = threads.find((thread) => thread.id === id);
    if (!target || (busy && id === activeId)) return;
    cancelScheduled(`chat:${id}`);
    cancelScheduled(`design:${target.projectId}`);
    cancelScheduled(`costing:${target.projectId}`);
    cancelScheduled(`job:${target.projectId}`);
    try {
      await deleteJob(target.projectId);
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "The chat could not be deleted.");
      return;
    }
    savedMetaRef.current.delete(id);
    titledChatsRef.current.delete(id);
    jobs.current = jobs.current.filter((job) => job.chatId !== id);
    const remaining = threads.filter((thread) => thread.id !== id);
    setThreads(remaining);
    if (id === activeId) {
      if (remaining.length === 0) {
        newChat();
      } else {
        void openThread(remaining[0].id);
      }
    }
  }

  /** Ensure the active chat exists in Supabase. Materializes a local draft New Chat on first submit/file/edit. */
  async function ensureJob(options?: { title?: string; skill?: SkillId }) {
    if (activeId !== DRAFT_CHAT_ID) {
      const thread = threads.find((item) => item.id === activeId);
      if (thread?.projectId) {
        if (getActiveProjectId() !== thread.projectId) setActiveJob({ projectId: thread.projectId, chatId: thread.id });
        return;
      }
    }
    if (!creatingDraftRef.current) {
      const targetSkill = options?.skill ?? skillRef.current;
      const mode = storedModeForSkill(targetSkill);
      const title = options?.title?.trim() || "New chat";
      const currentMeta = getJob();
      creatingDraftRef.current = createJob({
        title,
        mode,
        document: getBooth(),
        costing: getCosting(),
        client: currentMeta.client,
        margin: currentMeta.margin,
        sourceKind: currentMeta.sourceKind,
      }).finally(() => {
        creatingDraftRef.current = null;
      });
    }
    const created = await creatingDraftRef.current;
    savedMetaRef.current.set(created.chatId, { title: created.title, mode: created.mode });
    jobs.current = [created, ...jobs.current.filter((job) => job.chatId !== created.chatId)];
    const thread = { ...threadFrom(created), skill: options?.skill ?? skillRef.current };
    loadedFor.current = created.chatId;
    setActiveJob({ projectId: created.projectId, chatId: created.chatId });
    showJob(created);
    setThreads((current) => [thread, ...current.filter((item) => item.id !== thread.id)]);
    setActiveId(created.chatId);
  }

  /** Finish any pending Stage 2 project load and pull Blender changes before dispatching a request. */
  async function prepareSend(startSeq: number): Promise<boolean> {
    setStopped(false);
    // If Stage 2 project work is still loading for an opened chat, finish it before sending so the server sees the full design & costing.
    if (workLoadRef.current && workLoadRef.current.chatId === getActiveChatId()) {
      await workLoadRef.current.promise;
    }
    if (openSeqRef.current !== startSeq) return false;
    if (blenderLinked()) {
      const pulled = await pullDesign(getBooth());
      if (openSeqRef.current !== startSeq) return false;
      if (pulled && designKey(pulled) !== designKey(getBooth())) {
        markPulled(pulled);
        onDocument(pulled);
        const id = getActiveChatId();
        jobs.current = jobs.current.map((job) => (job.chatId === id ? { ...job, document: pulled } : job));
      }
    }
    return openSeqRef.current === startSeq;
  }

  /**
   * Dispatch a request to useChat without blocking composer cleanup on full stream completion.
   * Passing `files` as an array ensures AbstractChat.sendMessage pushes the user message and flips
   * status to "submitted" synchronously before awaiting network streaming.
   */
  function dispatchSend(
    message: { text: string; files?: { type: "file"; mediaType: string; filename: string; url: string }[]; metadata?: unknown } | undefined,
    options: Parameters<typeof sendMessage>[1],
  ) {
    const promise = sendMessage(message ? { ...message, files: message.files ?? [] } : undefined, options);
    setPendingSubmission(null);
    submittingRef.current = false;
    void promise.catch(() => undefined);
  }

  /** Stop ends the reply on the server. The chat follows it until the server has stored where it stopped. */
  function stopReply() {
    if (!busy || submitting || !activeId || activeId === DRAFT_CHAT_ID) return;
    void stopChatRun(activeId);
    if (status === "submitted" || status === "streaming") void stop();
    else setStopped(true);
    setMessages((current) => clearContinuationFlag(current));
    setBackground(true);
  }

  /** Resume a paused assistant reply on the same message only when the user clicks Continue. */
  async function continueReply() {
    if (submittingRef.current || busy || !providerReady || !canContinueTurn(messages)) return;
    submittingRef.current = true;
    clearError();
    setAttachError(null);
    setPendingSubmission({ text: "", files: [], mentions: [], phase: "continuing" });
    const startSeq = openSeqRef.current;
    try {
      const readyToSend = await prepareSend(startSeq);
      if (!readyToSend) {
        setPendingSubmission(null);
        submittingRef.current = false;
        return;
      }
      dispatchSend(undefined, { body: { skill: requestSkill, mode: sentLegacyMode(requestSkill) } });
    } catch (err) {
      setPendingSubmission(null);
      submittingRef.current = false;
      setAttachError(err instanceof Error ? err.message : "Could not continue the reply.");
    }
  }

  function dismissContinue() {
    const id = messages.at(-1)?.id;
    if (!id) return;
    setDismissedContinueIds((current) => {
      const next = new Set(current);
      next.add(id);
      return next;
    });
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const trimmed = text.trim();
    const streamingNow = status === "submitted" || status === "streaming";
    const pendingQuestions = openAskUserCallIds(messages);
    if (submittingRef.current || (!trimmed && attachments.length === 0) || streamingNow || !providerReady) return;
    if (busy && pendingQuestions.length === 0) return;

    submittingRef.current = true;
    const draftText = text;
    const draftAttachments = attachments;
    const sentText = trimmed || defaultAttachmentPrompt(skillRef.current);
    const mentions = describeSelection(getBooth(), getSelection());
    const startSeq = openSeqRef.current;
    const nextTitle = trimmed ? formatChatTitle(trimmed, 48) : "New chat";

    clearError();
    setAttachError(null);
    setText("");
    setAttachments([]);
    setPendingSubmission({
      text: sentText,
      files: draftAttachments.map(({ id, file }) => ({
        id,
        name: file.name,
        mediaType: file.type || "image/png",
        size: file.size,
        file,
      })),
      mentions,
      phase: activeId === DRAFT_CHAT_ID ? "preparing" : draftAttachments.length > 0 ? "uploading" : "sending",
    });

    const restoreDraft = (message: string) => {
      if (openSeqRef.current === startSeq) {
        setText((current) => (current ? current : draftText));
        setAttachments((current) => (current.length > 0 ? current : draftAttachments));
        setAttachError(message);
      }
      setPendingSubmission(null);
      submittingRef.current = false;
    };

    try {
      await ensureJob({ title: nextTitle, skill: skillRef.current });
    } catch (error) {
      restoreDraft(error instanceof Error ? error.message : "The job could not be created.");
      return;
    }
    if (openSeqRef.current !== startSeq) {
      setPendingSubmission(null);
      submittingRef.current = false;
      return;
    }
    const targetChatId = getActiveChatId();
    if (trimmed && targetChatId) {
      setThreads((current) =>
        current.map((thread) =>
          thread.id === targetChatId && thread.title === "New chat" ? { ...thread, title: nextTitle } : thread,
        ),
      );
    }
    let files: { type: "file"; mediaType: string; filename: string; url: string }[] = [];
    if (draftAttachments.length > 0) {
      setPendingSubmission((current) => (current ? { ...current, phase: "uploading" } : current));
      try {
        files = await Promise.all(
          draftAttachments.map(async ({ file }) => {
            // The file is already in storage. The link keeps this request under the platform body limit.
            const path = await uploadAttachment(file);
            return { type: "file" as const, mediaType: file.type || "image/png", filename: file.name, url: `sb://studio-attachments/${path}` };
          }),
        );
      } catch (error) {
        restoreDraft(error instanceof Error ? error.message : "The file could not be saved.");
        return;
      }
      if (openSeqRef.current !== startSeq) {
        setPendingSubmission(null);
        submittingRef.current = false;
        return;
      }
    }
    setPendingSubmission((current) => (current ? { ...current, phase: "sending" } : current));
    try {
      // A typed message has to close the paused question first. The note tells the model this was not a Skip click.
      if (pendingQuestions.length > 0) {
        setStopped(false);
        setBackground(false);
        for (const toolCallId of pendingQuestions) {
          await addToolOutput({
            tool: "askUser",
            toolCallId,
            output: { answers: [], skipped: true, note: ASK_USER_CHAT_NOTE },
          });
        }
      }
      const readyToSend = await prepareSend(startSeq);
      if (!readyToSend) {
        setPendingSubmission(null);
        submittingRef.current = false;
        return;
      }
      dispatchSend(
        {
          text: sentText,
          files,
          ...(mentions.length > 0 ? { metadata: { mentions } } : {}),
        },
        { body: { skill: requestSkill, mode: sentLegacyMode(requestSkill) } },
      );
    } catch (error) {
      restoreDraft(error instanceof Error ? error.message : "Could not send your message.");
    }
  }

  function addFiles(incoming: File[]) {
    setAttachError(null);
    const accepted: Attachment[] = [];
    let problem: string | null = null;
    for (const file of incoming) {
      const readable = file.type.startsWith("image/") || file.type === "application/pdf";
      if (!readable) problem = `${file.name} is not an image or a PDF.`;
      else if (file.size > MAX_ATTACHMENT_BYTES) problem = `${file.name} is over ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.`;
      else accepted.push({ id: createId(), file });
    }
    if (attachments.length + accepted.length > MAX_ATTACHMENTS) problem = `Attach up to ${MAX_ATTACHMENTS} files per message.`;
    setAttachments((current) => [...current, ...accepted].slice(0, MAX_ATTACHMENTS));
    if (problem) setAttachError(problem);
  }

  async function requestSimulationEdit(edit: { instruction: string; region: ImageRegion; baseImage: string; references: { name: string; url: string }[] }) {
    if (submittingRef.current || busy || !providerReady || !imageReady) return;
    submittingRef.current = true;
    clearError();
    setAttachError(null);
    // This request is an image edit. The thread mode stays Engineering, and requestMode is not set to "image".
    // dispatchSend() merges { mode: "image" } over the transport body for this call only. An automatic resend
    // reads requestMode, which the layout effect keeps on the open mode.
    const placed = edit.references.length > 0 ? "Print the uploaded artwork in that area, fitted to the surface and lit like the rest of the stand." : "";
    const instruction = edit.instruction.trim();
    const editText = [regionLine(edit.region), placed, instruction || "Apply the change in that area only."].filter(Boolean).join("\n\n");
    const editTitle = formatChatTitle(instruction || "Edit the simulation", 48);
    const startSeq = openSeqRef.current;
    setPendingSubmission({ text: editText, files: [], mentions: [], phase: "uploading" });
    try {
      await ensureJob({ title: editTitle, skill: "simulation" });
      if (openSeqRef.current !== startSeq) {
        setPendingSubmission(null);
        submittingRef.current = false;
        return;
      }
      const targetChatId = getActiveChatId();
      if (targetChatId) {
        setThreads((current) =>
          current.map((thread) =>
            thread.id === targetChatId && thread.title === "New chat" ? { ...thread, title: editTitle } : thread,
          ),
        );
      }
      const files = [
        { type: "file" as const, mediaType: "image/png", filename: `simulation-${createId()}.png`, url: edit.baseImage },
        ...edit.references.slice(0, 4).map((file) => ({
          type: "file" as const,
          mediaType: file.url.match(/^data:(image\/[a-z0-9.+-]+);/i)?.[1] || "image/png",
          filename: file.name,
          url: file.url,
        })),
      ];
      for (const part of files) {
        const blob = await fetch(part.url).then((response) => response.blob());
        const path = await uploadAttachment(new File([blob], part.filename, { type: part.mediaType }));
        part.url = `sb://studio-attachments/${path}`;
      }
      setPendingSubmission((current) => (current ? { ...current, phase: "sending" } : current));
      const readyToSend = await prepareSend(startSeq);
      if (!readyToSend) {
        setPendingSubmission(null);
        submittingRef.current = false;
        return;
      }
      dispatchSend(
        {
          text: editText,
          files,
          metadata: { simulationEdit: { region: edit.region } },
        },
        { body: { skill: "simulation", mode: "image" } },
      );
    } catch (error) {
      setPendingSubmission(null);
      submittingRef.current = false;
      setAttachError(error instanceof Error ? error.message : "The simulation edit could not be sent.");
    }
  }

  function setSkill(next: SkillId) {
    skillRef.current = next;
    requestSkill = next;
    if (activeId === DRAFT_CHAT_ID) {
      setDraftSkill(next);
      return;
    }
    setThreads((current) => current.map((thread) => (thread.id === activeId ? { ...thread, skill: next } : thread)));
  }

  async function runSkill(next: SkillId, prompt: string) {
    if (submittingRef.current || busy || !providerReady) return;
    if (next === "simulation" && !imageReady) return;
    if ((next === "assemble" || next === "check") && getBooth().parts.length === 0) return;
    submittingRef.current = true;
    clearError();
    setAttachError(null);
    const startSeq = openSeqRef.current;
    setPendingSubmission({
      text: prompt,
      files: [],
      mentions: [],
      phase: activeId === DRAFT_CHAT_ID ? "preparing" : "sending",
    });
    try {
      await ensureJob({ title: formatChatTitle(prompt, 48), skill: next });
      if (openSeqRef.current !== startSeq) {
        setPendingSubmission(null);
        submittingRef.current = false;
        return;
      }
      setSkill(next);
      setPendingSubmission((current) => (current ? { ...current, phase: "sending" } : current));
      const readyToSend = await prepareSend(startSeq);
      if (!readyToSend) {
        setPendingSubmission(null);
        submittingRef.current = false;
        return;
      }
      dispatchSend({ text: prompt }, { body: { skill: next, mode: sentLegacyMode(next) } });
    } catch (error) {
      setPendingSubmission(null);
      submittingRef.current = false;
      setAttachError(error instanceof Error ? error.message : "The job could not be created.");
    }
  }

  async function assembleStand() {
    await runSkill("assemble", ASSEMBLE_MESSAGE);
  }

  async function answerQuestion(toolCallId: string, output: AskUserOutput) {
    const asked = messages.flatMap((message) => message.parts).find((part) => isToolUIPart(part) && part.toolCallId === toolCallId);
    const kept = findingIdsToAccept(asked && isToolUIPart(asked) ? asked.input : undefined, output);
    // The next request reads getBooth() into its body. Accept before that send, or the production-file gate still blocks.
    if (kept.length > 0) {
      const next = kept.reduce((document, id) => acceptFinding(document, id, true), getBooth());
      onDocument(next);
      jobs.current = jobs.current.map((job) => (job.chatId === activeId ? { ...job, document: next } : job));
    }
    setStopped(false);
    setBackground(false);
    await addToolOutput({
      tool: "askUser",
      toolCallId,
      output,
      options: { body: { skill: requestSkill, mode: sentLegacyMode(requestSkill) } },
    });
  }

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape" && busy) {
      event.preventDefault();
      stopReply();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  }

  const value: ChatContextValue = {
    threads,
    activeId,
    activeTitle: threads.find((thread) => thread.id === activeId)?.title ?? "Chat",
    messages,
    text,
    setText,
    skill,
    setSkill,
    runSkill,
    attachments,
    attachError,
    addFiles,
    removeFile: (id) => {
      setAttachError(null);
      setAttachments((current) => current.filter((item) => item.id !== id));
    },
    openPanel: onOpenPanel,
    busy,
    submitting,
    pendingSubmission,
    canContinue,
    continueReply,
    dismissContinue,
    stop: stopReply,
    stopped,
    assembling: busy && skill === "assemble",
    questionOpen: openAskUserCallIds(messages).length > 0,
    replying: status === "submitted" || status === "streaming",
    ready,
    threadsLoaded,
    opening,
    activeSimulationPath: activeThread?.simulationPath ?? null,
    activeHasPrice: activeThread?.hasPrice ?? false,
    activeHasSimulation: activeThread?.hasSimulation ?? false,
    activePartCount: activeThread?.partCount ?? 0,
    ensureJob,
    error: error ?? (cloudError || savedError ? new Error(cloudError || savedError || "") : undefined),
    providerReady,
    imageReady,
    imageKeyMissing,
    provider,
    model,
    openThread,
    newChat,
    sceneEmpty,
    deleteChat,
    submit,
    onComposerKeyDown,
    requestSimulationEdit,
    assembleStand,
    answerQuestion,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

type ChatFilter = "recent" | "clients" | "priced" | "simulations" | "unassigned";

const CHAT_FILTER_OPTIONS: { id: ChatFilter; label: string; header: string; empty: string }[] = [
  { id: "recent", label: "Recents", header: "Recents", empty: "No chats yet" },
  { id: "clients", label: "By clients", header: "Clients", empty: "No clients yet" },
  { id: "priced", label: "Priced", header: "Priced", empty: "No priced chats yet" },
  { id: "simulations", label: "Simulations", header: "Simulations", empty: "No simulations yet" },
  { id: "unassigned", label: "General", header: "General", empty: "All chats have a client" },
];

const VALID_CHAT_FILTERS = new Set<ChatFilter>(["recent", "clients", "priced", "simulations", "unassigned"]);

const chatGroupListeners = new Set<() => void>();

function subscribeChatGroup(listener: () => void) {
  chatGroupListeners.add(listener);
  return () => {
    chatGroupListeners.delete(listener);
  };
}

function readChatGroup(): ChatFilter {
  if (typeof window === "undefined") return "recent";
  const raw = window.localStorage.getItem("proink.chatGroupBy");
  if (raw && VALID_CHAT_FILTERS.has(raw as ChatFilter)) return raw as ChatFilter;
  return "recent";
}

function writeChatGroup(next: ChatFilter) {
  if (typeof window !== "undefined") window.localStorage.setItem("proink.chatGroupBy", next);
  chatGroupListeners.forEach((listener) => listener());
}

function recentBucketLabel(iso: string): "Today" | "Yesterday" | "Last 7 days" | "Earlier" {
  if (!iso) return "Earlier";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "Earlier";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  if (time >= startOfToday) return "Today";
  if (time >= startOfToday - dayMs) return "Yesterday";
  if (time >= startOfToday - 7 * dayMs) return "Last 7 days";
  return "Earlier";
}

const NO_CLIENT_FOLDER = "General";

/**
 * Format a chat title: strip ellipses/repeated punctuation, capitalize the first letter,
 * and trim to the last complete word when `maxChars` is provided (never appending "...").
 */
function formatChatTitle(raw: string, maxChars?: number): string {
  const cleaned = raw
    .replace(/\.{2,}|,{2,}|…+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,…;:\-–—(\[{]+$/g, "")
    .trim();
  if (!cleaned) return "New chat";
  let result = cleaned;
  if (maxChars && result.length > maxChars) {
    const slice = result.slice(0, maxChars + 1);
    const lastSpace = slice.lastIndexOf(" ");
    result = (lastSpace > 0 ? slice.slice(0, lastSpace) : result.slice(0, maxChars))
      .replace(/[.,…;:\-–—(\[{]+$/g, "")
      .trim();
    if (!result) result = cleaned.slice(0, maxChars).trim();
  }
  return result.charAt(0).toUpperCase() + result.slice(1);
}

function ChatRow({
  thread,
  active,
  busy,
  nested = false,
  onOpen,
  onDelete,
}: {
  thread: Thread;
  active: boolean;
  busy: boolean;
  nested?: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const fullTitle = formatChatTitle(thread.title);
  const displayTitle = fullTitle;
  return (
    <li className="group min-w-0">
      <div
        className={`relative flex min-w-0 items-center rounded-lg transition-colors ${
          active
            ? "bg-accent-soft text-brand-navy dark:text-ink"
            : "text-ink/75 hover:bg-sidebar-raised/70 hover:text-ink"
        }`}
      >
        <button
          type="button"
          onClick={onOpen}
          title={fullTitle}
          className={`flex min-w-0 flex-1 items-center gap-2 text-left leading-[1.35] disabled:cursor-not-allowed disabled:opacity-50 ${
            nested ? "py-1.5 pl-2.5 pr-7 text-[12.5px]" : "py-[7px] pl-2.5 pr-7 text-[13px]"
          } ${active ? "font-medium" : "font-normal"}`}
        >
          {active && busy ? <BrandMark size={13} spinning /> : null}
          <span className="truncate">{displayTitle}</span>
        </button>
        <button
          type="button"
          aria-label={`Delete ${fullTitle}`}
          title={active && busy ? "Wait for the reply to finish" : "Delete chat"}
          disabled={active && busy}
          onClick={onDelete}
          className="absolute right-1 flex h-6 w-6 items-center justify-center rounded-md text-subtle opacity-0 transition-opacity group-hover:opacity-100 hover:bg-danger-soft hover:text-danger focus-visible:opacity-100 disabled:pointer-events-none disabled:opacity-0"
        >
          <Trash2 size={13} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

function DeleteChatDialog({
  thread,
  deleting,
  onCancel,
  onConfirm,
}: {
  thread: Thread;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const title = formatChatTitle(thread.title);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape" && !deleting) onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleting, onCancel]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-chat-title"
      aria-describedby="delete-chat-desc"
      onClick={(event) => {
        if (event.target === event.currentTarget && !deleting) onCancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-[2px]"
    >
      <div className="animate-pop w-full max-w-[360px] rounded-2xl border border-line bg-panel p-5 shadow-pop">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-danger-soft text-danger">
            <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="delete-chat-title" className="text-[15px] font-semibold text-ink">
              Delete chat?
            </h2>
            <p id="delete-chat-desc" className="mt-1 text-[13px] leading-relaxed text-muted">
              <span className="font-medium text-ink">&ldquo;{title}&rdquo;</span> and its quote, files, and drawing will be permanently removed.
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="rounded-lg border border-line bg-panel px-3.5 py-1.5 text-[13px] font-medium text-ink transition-colors hover:bg-raised disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            autoFocus
            disabled={deleting}
            onClick={onConfirm}
            className="rounded-lg bg-danger px-3.5 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ChatList() {
  const { threads, activeId, openThread, newChat, deleteChat, busy, threadsLoaded } = useChatStudio();
  const activeJob = useSyncExternalStore(subscribeJob, getJob, getServerJob);
  const activeBooth = useSyncExternalStore(subscribeBooth, getBooth, getServerBooth);
  const activeCosting = useSyncExternalStore(subscribeCosting, getCosting, getServerCosting);
  const activeSim = useSyncExternalStore(subscribeSimulation, getSimulation, getServerSimulation);
  const savedClients = useSyncExternalStore(subscribeClients, getClients, getServerClients);
  const filter = useSyncExternalStore(subscribeChatGroup, readChatGroup, () => "recent" as ChatFilter);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [filterOpen, setFilterOpen] = useState(false);
  const [addingClient, setAddingClient] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [pendingDelete, setPendingDelete] = useState<Thread | null>(null);
  const [deleting, setDeleting] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);
  const newClientInputRef = useRef<HTMLInputElement>(null);

  const activeFilterMeta = CHAT_FILTER_OPTIONS.find((item) => item.id === filter) ?? CHAT_FILTER_OPTIONS[0];
  const isFiltered = filter !== "recent";

  async function confirmDelete() {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try {
      await deleteChat(pendingDelete.id);
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  }

  useEffect(() => {
    if (!filterOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (!filterRef.current?.contains(event.target as Node)) setFilterOpen(false);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setFilterOpen(false);
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [filterOpen]);

  const resolvedThreads = useMemo(
    () =>
      threads.map((thread) =>
        thread.id === activeId
          ? {
              ...thread,
              clientName: activeJob.client.name,
              hasPrice: thread.hasPrice || jobHasPrice(activeBooth, activeCosting),
              hasSimulation: thread.hasSimulation || Boolean(activeSim),
            }
          : thread,
      ),
    [threads, activeId, activeJob.client.name, activeBooth, activeCosting, activeSim],
  );

  const recentGroups = useMemo(() => {
    const order: Array<"Today" | "Yesterday" | "Last 7 days" | "Earlier"> = ["Today", "Yesterday", "Last 7 days", "Earlier"];
    const map = new Map<string, Thread[]>();
    for (const thread of resolvedThreads) {
      const label = recentBucketLabel(thread.updatedAt);
      const list = map.get(label);
      if (list) list.push(thread);
      else map.set(label, [thread]);
    }
    return order.flatMap((label) => {
      const items = map.get(label);
      return items && items.length > 0 ? [{ label, items }] : [];
    });
  }, [resolvedThreads]);

  const filteredThreads = useMemo(() => {
    if (filter === "priced") return resolvedThreads.filter((thread) => thread.hasPrice);
    if (filter === "simulations") return resolvedThreads.filter((thread) => thread.hasSimulation);
    if (filter === "unassigned") return resolvedThreads.filter((thread) => !thread.clientName.trim());
    return resolvedThreads;
  }, [resolvedThreads, filter]);

  const clientFolders = useMemo(() => {
    const clientByKey = new Map<string, { id: string; name: string }>();
    for (const client of savedClients) {
      clientByKey.set(client.name.trim().toLowerCase(), { id: client.id, name: client.name });
    }
    const named = new Map<string, { key: string; id: string | null; label: string; items: Thread[] }>();
    const ungrouped: Thread[] = [];
    for (const thread of resolvedThreads) {
      const label = thread.clientName.trim();
      if (!label) {
        ungrouped.push(thread);
        continue;
      }
      const key = label.toLowerCase();
      const existing = named.get(key);
      if (existing) existing.items.push(thread);
      else named.set(key, { key, id: clientByKey.get(key)?.id ?? null, label: clientByKey.get(key)?.name ?? label, items: [thread] });
    }
    // Include saved clients that do not have chats yet so newly created client folders appear immediately.
    for (const client of [...savedClients].reverse()) {
      const key = client.name.trim().toLowerCase();
      if (!named.has(key)) {
        named.set(key, { key, id: client.id, label: client.name, items: [] });
      }
    }
    const folders: Array<{ key: string; id: string | null; label: string; items: Thread[]; isEmptyClient?: boolean }> = Array.from(named.values());
    if (ungrouped.length > 0) {
      folders.push({ key: "__no_client__", id: null, label: NO_CLIENT_FOLDER, items: ungrouped, isEmptyClient: true });
    }
    return folders;
  }, [resolvedThreads, savedClients]);

  function toggleFolder(key: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function startAddClient() {
    setFilterOpen(false);
    setAddingClient(true);
    setNewClientName("");
    requestAnimationFrame(() => newClientInputRef.current?.focus());
  }

  function submitNewClient(event: FormEvent) {
    event.preventDefault();
    const trimmed = newClientName.trim();
    if (!trimmed) {
      setAddingClient(false);
      return;
    }
    const created = addClient(trimmed);
    setAddingClient(false);
    setNewClientName("");
    writeChatGroup("clients");
    const key = created.name.trim().toLowerCase();
    setCollapsed((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Compact header with New client (+) and Filter dropdown */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
        <span className="text-[11px] font-semibold tracking-wider text-subtle uppercase">
          {activeFilterMeta.header}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={startAddClient}
            title="New client"
            aria-label="New client"
            className={`flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
              addingClient ? "bg-accent-soft text-accent" : "text-muted hover:bg-sidebar-raised hover:text-ink"
            }`}
          >
            <FolderPlus size={14} strokeWidth={1.9} aria-hidden="true" />
          </button>

          <div ref={filterRef} className="relative">
            <button
              type="button"
              onClick={() => setFilterOpen((open) => !open)}
              aria-expanded={filterOpen}
              aria-label="Filter chats"
              title={`Filter: ${activeFilterMeta.label}`}
              className={`relative flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
                filterOpen || isFiltered
                  ? "bg-accent-soft text-accent"
                  : "text-muted hover:bg-sidebar-raised hover:text-ink"
              }`}
            >
              <ListFilter size={14} strokeWidth={2} aria-hidden="true" />
              {isFiltered ? (
                <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
              ) : null}
            </button>

            {filterOpen ? (
              <div
                role="menu"
                aria-label="Filter sidebar list"
                className="animate-pop absolute top-full right-0 z-40 mt-1 w-44 rounded-xl border border-line bg-panel p-1 shadow-pop"
              >
                {CHAT_FILTER_OPTIONS.map((option) => {
                  const selected = filter === option.id;
                  const Icon =
                    option.id === "recent"
                      ? Clock
                      : option.id === "clients"
                        ? Folder
                        : option.id === "priced"
                          ? Receipt
                          : option.id === "simulations"
                            ? Aperture
                            : Inbox;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => {
                        writeChatGroup(option.id);
                        setFilterOpen(false);
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                        selected ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-raised"
                      }`}
                    >
                      <Icon size={13} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                      <span className="flex-1">{option.label}</span>
                      {selected ? <Check size={13} strokeWidth={2.5} aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Inline New client creation bar */}
      {addingClient ? (
        <form onSubmit={submitNewClient} className="animate-rise mb-2 ml-2.5 mr-3 flex items-center gap-1 rounded-lg border border-accent-line bg-panel px-2 py-1 shadow-soft">
          <FolderPlus size={13} className="shrink-0 text-accent" aria-hidden="true" />
          <input
            ref={newClientInputRef}
            value={newClientName}
            onChange={(event) => setNewClientName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setAddingClient(false);
                setNewClientName("");
              }
            }}
            placeholder="Client name…"
            aria-label="New client name"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-subtle"
          />
          <button
            type="submit"
            disabled={!newClientName.trim()}
            aria-label="Save client"
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent text-on-accent transition-opacity hover:opacity-90 disabled:opacity-35"
          >
            <Check size={11} strokeWidth={2.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Cancel"
            onClick={() => {
              setAddingClient(false);
              setNewClientName("");
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-subtle hover:bg-raised hover:text-ink"
          >
            <X size={11} strokeWidth={2.25} aria-hidden="true" />
          </button>
        </form>
      ) : null}

      {!threadsLoaded ? (
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto overflow-x-hidden pl-2.5 pr-3 pt-1 pb-3" aria-busy="true" aria-label="Loading chats">
          {[0, 1, 2].map((row) => (
            <li key={row} className="h-8 animate-pulse rounded-lg bg-sidebar-raised" />
          ))}
        </ul>
      ) : filter === "recent" ? (
        recentGroups.length <= 1 ? (
          <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-2.5 pb-3">
            {resolvedThreads.map((thread) => (
              <ChatRow
                key={thread.id}
                thread={thread}
                active={thread.id === activeId}
                busy={busy}
                onOpen={() => openThread(thread.id)}
                onDelete={() => setPendingDelete(thread)}
              />
            ))}
          </ul>
        ) : (
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overflow-x-hidden px-2.5 pb-3">
            {recentGroups.map((group) => (
              <div key={group.label}>
                <p className="px-2.5 pb-1 text-[10.5px] font-medium text-subtle">{group.label}</p>
                <ul className="space-y-0.5">
                  {group.items.map((thread) => (
                    <ChatRow
                      key={thread.id}
                      thread={thread}
                      active={thread.id === activeId}
                      busy={busy}
                      onOpen={() => openThread(thread.id)}
                      onDelete={() => setPendingDelete(thread)}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )
      ) : filter === "clients" ? (
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto overflow-x-hidden px-2.5 pb-3">
          {clientFolders.map((folder) => {
            const hasItems = folder.items.length > 0;
            const isOpen = hasItems && !collapsed.has(folder.key);
            const FolderIcon = isOpen ? FolderOpen : Folder;
            return (
              <div key={folder.key} className="min-w-0">
                <div className="group/folder relative flex min-w-0 items-center">
                  <button
                    type="button"
                    aria-expanded={hasItems ? isOpen : undefined}
                    onClick={() => {
                      if (hasItems) toggleFolder(folder.key);
                    }}
                    className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg py-1.5 pl-1.5 pr-2 text-left text-[12.5px] transition-colors hover:bg-sidebar-raised/60 ${
                      folder.isEmptyClient ? "font-normal text-muted" : "font-medium text-ink"
                    }`}
                  >
                    <ChevronRight
                      size={12}
                      strokeWidth={2.25}
                      aria-hidden="true"
                      className={`shrink-0 text-subtle transition-transform duration-150 ${
                        !hasItems ? "opacity-30" : isOpen ? "rotate-90" : ""
                      }`}
                    />
                    <FolderIcon
                      size={14}
                      strokeWidth={1.85}
                      aria-hidden="true"
                      className={`shrink-0 ${folder.isEmptyClient ? "text-subtle" : "text-muted"}`}
                    />
                    <span className="min-w-0 flex-1 truncate">{folder.label}</span>
                    <span
                      className={`shrink-0 font-mono text-[11px] tabular-nums text-subtle transition-opacity ${
                        !folder.isEmptyClient ? "group-hover/folder:opacity-0" : ""
                      }`}
                    >
                      {folder.items.length}
                    </span>
                  </button>
                  {!folder.isEmptyClient ? (
                    <button
                      type="button"
                      aria-label={`New chat for ${folder.label}`}
                      title={`New chat for ${folder.label}`}
                      onClick={() => newChat({ id: folder.id, name: folder.label })}
                      className="absolute right-1 flex h-6 w-6 items-center justify-center rounded-md text-muted opacity-0 transition-opacity group-hover/folder:opacity-100 hover:bg-sidebar-raised hover:text-ink focus-visible:opacity-100"
                    >
                      <Plus size={13} strokeWidth={2.25} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
                {isOpen ? (
                  <ul className="mt-0.5 ml-3 space-y-0.5 border-l border-sidebar-line/90 pl-2">
                    {folder.items.map((thread) => (
                      <ChatRow
                        key={thread.id}
                        thread={thread}
                        active={thread.id === activeId}
                        busy={busy}
                        nested
                        onOpen={() => openThread(thread.id)}
                        onDelete={() => setPendingDelete(thread)}
                      />
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : filteredThreads.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
          <p className="text-xs text-muted">{activeFilterMeta.empty}</p>
          <button
            type="button"
            onClick={() => writeChatGroup("recent")}
            className="text-xs font-medium text-accent hover:underline"
          >
            Show recents
          </button>
        </div>
      ) : (
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-2.5 pb-3">
          {filteredThreads.map((thread) => (
            <ChatRow
              key={thread.id}
              thread={thread}
              active={thread.id === activeId}
              busy={busy}
              onOpen={() => openThread(thread.id)}
              onDelete={() => setPendingDelete(thread)}
            />
          ))}
        </ul>
      )}

      {pendingDelete ? (
        <DeleteChatDialog
          thread={pendingDelete}
          deleting={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
    </div>
  );
}

/**
 * Ready-made first messages. Each one tells the AI what kind of file it is looking at and what to do with it,
 * and ends on a line the user finishes. They run in Pricing, which prices the job and does not draw it.
 */
const STARTERS: { id: string; label: string; hint: string; Icon: typeof FileText; prompt: string }[] = [
  {
    id: "simulation",
    label: "Price a render",
    hint: "Attach a render or AI image of the stand to price it",
    Icon: ImageIcon,
    prompt:
      "The attached image is a simulation (a render) of the stand. List every element the workshop builds from it, with a size and a material for each, then price the job. There is no scale in a render, so use the reference size below and do not invent other sizes. If I gave none, ask me for one first.\n\nReference size (for example the stand width, or the counter height): ",
  },
  {
    id: "technical",
    label: "Technical sheet",
    hint: "Attach a drawing, sheet or PDF with dimensions",
    Icon: FileText,
    prompt:
      "The attached file is the technical sheet. Read every dimension, material note, quantity and bill of materials exactly as written, list the elements, then price the job. Sizes written on the sheet are final, so do not change them. If something is unclear or missing, ask me.\n\nExtra details (finish, quantity, anything not on the sheet): ",
  },
  {
    id: "3d",
    label: "3D file",
    hint: "Attach views or an export of a 3D model",
    Icon: Box,
    prompt:
      "The attached files are views or an export of a 3D model of the stand. Use the views to list every element the workshop builds, with a size and a material for each, then price the job. Use the overall size below to scale the model.\n\nOverall size (width × depth × height) and materials: ",
  },
];

const SKILL_ICON: Record<SkillId, typeof Receipt> = {
  pricing: Receipt,
  simulation: Sparkles,
  cut_list: Scissors,
  assemble: Box,
  check: ListChecks,
  assistant: BookOpen,
};

function SkillChoices({ skill, onChange, imageKeyMissing }: { skill: SkillId; onChange: (skill: SkillId) => void; imageKeyMissing: boolean }) {
  const close = useCloseMenu();
  const quotePhase = SKILLS.filter((item) => item.phase === "quote");
  const engineeringPhase = SKILLS.filter((item) => item.phase === "engineering");
  const studioPhase = SKILLS.filter((item) => item.phase === "studio");
  const renderOption = (option: (typeof SKILLS)[number]) => {
    const selected = skill === option.id;
    const isSimMissing = option.id === "simulation" && imageKeyMissing;
    const Icon = SKILL_ICON[option.id];
    return (
      <button
        key={option.id}
        type="button"
        onClick={() => {
          onChange(option.id);
          close();
        }}
        className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
          selected ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-raised"
        }`}
      >
        <span
          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
            selected ? "bg-panel text-accent shadow-soft" : "bg-raised text-muted"
          }`}
          aria-hidden="true"
        >
          <Icon size={13} strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block leading-4">{option.label}</span>
          <span className="mt-0.5 block text-[10.5px] leading-4 font-normal text-muted">
            {isSimMissing ? "Needs Google image key in .env.local." : option.detail}
          </span>
        </span>
        {selected ? <Check size={14} strokeWidth={2.5} className="mt-1 shrink-0 text-accent" aria-hidden="true" /> : null}
      </button>
    );
  };
  return (
    <div className="p-2">
      <p className="eyebrow px-2.5 pt-1 pb-1.5">Client quote</p>
      <div className="space-y-0.5">{quotePhase.map(renderOption)}</div>
      <div className="my-2 h-px bg-line" />
      <p className="eyebrow px-2.5 pt-0.5 pb-1.5">Workshop engineering</p>
      <div className="space-y-0.5">{engineeringPhase.map(renderOption)}</div>
      {studioPhase.length > 0 ? (
        <>
          <div className="my-2 h-px bg-line" />
          <p className="eyebrow px-2.5 pt-0.5 pb-1.5">Studio database</p>
          <div className="space-y-0.5">{studioPhase.map(renderOption)}</div>
        </>
      ) : null}
    </div>
  );
}

function SkillMenu({ skill, onChange, imageKeyMissing }: { skill: SkillId; onChange: (skill: SkillId) => void; imageKeyMissing: boolean }) {
  const info = skillById(skill) ?? SKILLS[0];
  const Icon = SKILL_ICON[info.id];
  return (
    <Menu
      label={
        <span className="flex items-center gap-1.5 text-[12px] font-medium">
          <Icon size={12} strokeWidth={2} className="shrink-0 text-accent" aria-hidden="true" />
          <span>{info.shortLabel}</span>
        </span>
      }
      side="top"
      align="left"
      width="w-76"
      variant="pill"
    >
      <SkillChoices skill={skill} onChange={onChange} imageKeyMissing={imageKeyMissing} />
    </Menu>
  );
}

function jobHasPrice(document: DesignDocument, costing: Costing) {
  return (
    costing.extras.length > 0 ||
    document.parts.length > 0 ||
    document.walls.some((wall) => wall.bays.length > 0)
  );
}

function extractImageAttachmentUrls(messages: UIMessage[]): string[] {
  const urls: string[] = [];
  for (const message of messages) {
    if (message.role !== "user") continue;
    for (const part of message.parts) {
      if (part.type === "file" && part.mediaType !== "application/pdf" && part.url?.startsWith("sb://")) {
        urls.push(part.url);
      }
    }
  }
  return urls;
}

function threadFrom(job: SavedJob): Thread {
  const skill = job.loadedWork
    ? defaultSkillForJob({ mode: job.mode, document: job.document })
    : defaultSkillForJob({ mode: job.mode, hasParts: job.hasParts, hasWalls: job.hasWalls, assembled: job.assembled });
  const hasPrice = job.loadedWork ? jobHasPrice(job.document, job.costing) : job.hasPrice;
  const partCount = job.loadedWork ? job.document.parts.length : job.partCount;
  return {
    id: job.chatId,
    projectId: job.projectId,
    title: job.title,
    skill,
    clientName: job.clientName ?? "",
    updatedAt: job.updatedAt || "",
    hasPrice,
    hasSimulation: Boolean(job.simulationPath),
    simulationPath: job.simulationPath,
    partCount,
  };
}

function PromptStarters({
  onPick,
  onStartSimulation,
  centered = false,
  label,
}: {
  onPick: (id: string, prompt: string) => void;
  onStartSimulation: () => void;
  centered?: boolean;
  label?: string;
}) {
  return (
    <div className={centered ? "mt-4 flex flex-col items-center" : "mt-3"}>
      {label ? (
        <p className={`mb-2 text-xs text-subtle ${centered ? "text-center" : ""}`}>
          {label}
        </p>
      ) : null}
      <div
        className={`flex flex-wrap items-center gap-1.5 ${centered ? "justify-center" : ""}`}
        role="group"
        aria-label={label ?? "Start from"}
      >
        {STARTERS.map(({ id, label: itemLabel, hint, Icon, prompt }) => (
          <button
            key={id}
            type="button"
            title={hint}
            onClick={() => onPick(id, prompt)}
            className="flex items-center gap-1.5 rounded-full border border-line/80 bg-raised/55 px-3 py-1.5 text-xs font-medium text-muted transition-all hover:border-accent-line hover:bg-panel hover:text-ink hover:shadow-soft"
          >
            <Icon size={13} strokeWidth={1.9} className="text-subtle" aria-hidden="true" />
            {itemLabel}
          </button>
        ))}
        <button
          type="button"
          title="Generate a photoreal stand render first, then price and engineer it"
          onClick={onStartSimulation}
          className="flex items-center gap-1.5 rounded-full border border-line/80 bg-raised/55 px-3 py-1.5 text-xs font-medium text-muted transition-all hover:border-accent-line hover:bg-panel hover:text-ink hover:shadow-soft"
        >
          <Sparkles size={13} strokeWidth={1.9} className="text-brand-blue" aria-hidden="true" />
          Generate simulation
        </button>
      </div>
    </div>
  );
}

export type ChatComposerHandle = {
  focus: () => void;
  startBrief: (kind?: "technical" | "simulation" | "3d") => void;
  startSimulation: () => void;
};

function hashSeed(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/** Mode-aware, rotating ProInk greeting (hydration-safe: uses a server-provided seed and omits timezone-sensitive hour when null). */
function emptyChatGreeting(input: { skill: SkillId; userName?: string; seed: number; hour: number | null }) {
  const name = input.userName?.trim().split(/\s+/)[0] ?? "";
  const timeOfDay = input.hour === null ? null : input.hour < 12 ? "morning" : input.hour < 18 ? "afternoon" : "evening";

  const pricingTimeLine =
    timeOfDay === null
      ? null
      : timeOfDay === "morning"
        ? name
          ? `Morning, ${name}. What are we pricing?`
          : "Morning. What are we pricing?"
        : timeOfDay === "afternoon"
          ? name
            ? `Afternoon, ${name}. What's next to price?`
            : "Afternoon. What's next to price?"
          : name
            ? `Still at it, ${name}? Let's get it priced.`
            : "Still at it? Let's get it priced.";

  const engineeringTimeLine =
    timeOfDay === null
      ? null
      : timeOfDay === "morning"
        ? name
          ? `Morning, ${name}. What's on the bench?`
          : "Morning. What's on the bench?"
        : timeOfDay === "afternoon"
          ? name
            ? `Afternoon, ${name}. What's next?`
            : "Afternoon. What's next?"
          : name
            ? `Still at it, ${name}? What's going up next?`
            : "Still at it? What's going up next?";

  const pools: Record<SkillId, string[]> = {
    pricing: [
      name ? `What are we pricing today, ${name}?` : "What are we pricing today?",
      name ? `Got a new brief, ${name}?` : "Got a new brief?",
      name ? `Which stand are we quoting, ${name}?` : "Which stand are we quoting?",
      name ? `What's on the workbench, ${name}?` : "What's on the workbench?",
      ...(pricingTimeLine ? [pricingTimeLine] : []),
    ],
    simulation: [
      name ? `What are we visualizing today, ${name}?` : "What are we visualizing today?",
      name ? `Ready to render the next stand, ${name}?` : "Ready to render the next stand?",
      name ? `Which stand are we mocking up, ${name}?` : "Which stand are we mocking up?",
      name ? `Let's picture the next booth, ${name}.` : "Let's picture the next booth.",
    ],
    cut_list: [
      name ? `What are we building today, ${name}?` : "What are we building today?",
      name ? `What's on the workbench, ${name}?` : "What's on the workbench?",
      name ? `Which stand is next, ${name}?` : "Which stand is next?",
      name ? `What's going up next, ${name}?` : "What's going up next?",
      ...(engineeringTimeLine ? [engineeringTimeLine] : []),
    ],
    assemble: [
      name ? `What are we building today, ${name}?` : "What are we building today?",
      name ? `Ready to assemble in 3D, ${name}?` : "Ready to assemble in 3D?",
      name ? `Let's put this stand together, ${name}.` : "Let's put this stand together.",
      name ? `What's going up next, ${name}?` : "What's going up next?",
    ],
    check: [
      name ? `Ready for the foreman check, ${name}?` : "Ready for the foreman check?",
      name ? `Let's inspect the build, ${name}.` : "Let's inspect the build.",
      name ? `Double-checking before the cut, ${name}?` : "Double-checking before the cut?",
    ],
    assistant: [
      name ? `Need a client number or spot size, ${name}?` : "Need a client number or spot size?",
      name ? `Which client or past job should I check, ${name}?` : "Which client or past job should I check?",
      name ? `Ask me about any client, location, or old chat, ${name}.` : "Ask me about any client, location, or old chat.",
    ],
  };

  const options = pools[input.skill] ?? pools.pricing;
  return options[Math.abs(input.seed) % options.length];
}

function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type PreviewFileItem = {
  id: string;
  name: string;
  mediaType: string;
  size?: number;
  file?: File;
  url?: string;
};

/** Reads a File or resolves a stored sb:// attachment link into a browser-displayable URL (Strict-Mode safe). */
function useResolvedPreviewUrl(input: { file?: File; url?: string; enabled?: boolean }) {
  const { file, url, enabled = true } = input;
  const directUrl = !file && url && /^(data:|blob:|https?:)/i.test(url) ? url : null;
  const [asyncUrl, setAsyncUrl] = useState<{ key: string; value: string | null; done: boolean }>({ key: "", value: null, done: false });
  const key = file ? `file:${file.name}:${file.size}:${file.lastModified}` : `url:${url ?? ""}`;

  useEffect(() => {
    if (!enabled || directUrl) return;
    let active = true;
    if (file) {
      // Images use FileReader data URL; PDFs use an object URL (needed for <iframe> PDF rendering) revoked on cleanup.
      if (file.type.startsWith("image/")) {
        const reader = new FileReader();
        reader.onload = () => {
          if (active) setAsyncUrl({ key, value: typeof reader.result === "string" ? reader.result : null, done: true });
        };
        reader.onerror = () => {
          if (active) setAsyncUrl({ key, value: null, done: true });
        };
        reader.readAsDataURL(file);
        return () => {
          active = false;
          reader.abort();
        };
      }
      const objectUrl = URL.createObjectURL(file);
      const timer = window.setTimeout(() => {
        if (active) setAsyncUrl({ key, value: objectUrl, done: true });
      }, 0);
      return () => {
        active = false;
        window.clearTimeout(timer);
        URL.revokeObjectURL(objectUrl);
      };
    }
    if (url) {
      void resolveAttachmentUrl(url)
        .then((signed) => {
          if (active) setAsyncUrl({ key, value: signed, done: true });
        })
        .catch(() => {
          if (active) setAsyncUrl({ key, value: null, done: true });
        });
      return () => {
        active = false;
      };
    }
    return undefined;
  }, [enabled, directUrl, file, url, key]);

  if (!enabled) return { src: null, loading: false };
  if (directUrl) return { src: directUrl, loading: false };
  const ready = asyncUrl.key === key && asyncUrl.done;
  return { src: ready ? asyncUrl.value : null, loading: Boolean(file || url) && !ready };
}

/** Compact clickable attachment pill inside the composer: mini thumbnail/icon + name + remove button. */
function AttachmentChip({
  file,
  onPreview,
  onRemove,
}: {
  file: File;
  onPreview: () => void;
  onRemove: () => void;
}) {
  const isImage = file.type.startsWith("image/");
  const { src } = useResolvedPreviewUrl({ file, enabled: isImage });

  return (
    <li className="inline-flex h-10 max-w-[216px] items-center rounded-xl border border-line bg-raised/55 p-1 transition-all hover:border-accent-line hover:bg-panel hover:shadow-soft">
      <button
        type="button"
        onClick={onPreview}
        title={`Preview ${file.name}`}
        aria-label={`Preview ${file.name}`}
        className="flex min-w-0 flex-1 items-center gap-2 pr-1 text-left"
      >
        {isImage ? (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line/70 bg-panel">
            {src ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={src} alt="" className="h-full w-full object-cover" />
            ) : (
              <ImageIcon size={14} className="text-subtle" aria-hidden="true" />
            )}
          </span>
        ) : (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-danger-soft text-danger" aria-hidden="true">
            <FileText size={14} strokeWidth={2} />
          </span>
        )}
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[12px] font-medium text-ink">{file.name}</span>
          <span className="block text-[10px] text-subtle">
            {isImage ? formatFileSize(file.size) : `PDF · ${formatFileSize(file.size)}`}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={`Remove ${file.name}`}
        title={`Remove ${file.name}`}
        onClick={onRemove}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-subtle transition-colors hover:bg-raised hover:text-ink"
      >
        <X size={12} strokeWidth={2.25} aria-hidden="true" />
      </button>
    </li>
  );
}

/** Compact clickable attachment pill for files already sent inside a chat message. */
function MessageFileCard({
  item,
  docked,
  onPreview,
}: {
  item: PreviewFileItem;
  docked: boolean;
  onPreview: () => void;
}) {
  const isPdf = item.mediaType === "application/pdf";
  const { src, loading } = useResolvedPreviewUrl({ file: item.file, url: item.url, enabled: !isPdf && Boolean(item.file || item.url) });

  return (
    <button
      type="button"
      onClick={onPreview}
      title={`Preview ${item.name}`}
      aria-label={`Preview ${item.name}`}
      className={`group inline-flex h-11 items-center gap-2 rounded-xl border border-line bg-panel py-1 pr-2.5 pl-1 text-left shadow-soft transition-all hover:border-accent-line hover:bg-raised/45 ${
        docked ? "max-w-[190px]" : "max-w-[230px]"
      }`}
    >
      {!isPdf ? (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line/70 bg-raised/60">
          {src ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={src} alt="" className="h-full w-full object-cover" />
          ) : (
            <ImageIcon size={14} className={loading ? "animate-pulse text-subtle" : "text-subtle"} aria-hidden="true" />
          )}
        </span>
      ) : (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-danger-soft text-danger" aria-hidden="true">
          <FileText size={15} strokeWidth={2} />
        </span>
      )}
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[12px] font-medium text-ink">{item.name}</span>
        <span className="block text-[10.5px] text-subtle transition-colors group-hover:text-accent">
          {isPdf ? "PDF" : "Image"}
        </span>
      </span>
    </button>
  );
}

/** Claude-style lightbox modal for inspecting attached images & PDFs with multi-file navigation. */
function FilePreviewDialog({
  items,
  index,
  onIndexChange,
  onClose,
}: {
  items: PreviewFileItem[];
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
}) {
  const safeIndex = Math.max(0, Math.min(index, items.length - 1));
  const current = items[safeIndex];
  const isPdf = current?.mediaType === "application/pdf";
  const { src, loading } = useResolvedPreviewUrl({ file: current?.file, url: current?.url, enabled: Boolean(current) });
  const [imageDims, setImageDims] = useState<{ id: string; width: number; height: number } | null>(null);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowLeft" && items.length > 1) {
        event.preventDefault();
        onIndexChange((safeIndex - 1 + items.length) % items.length);
      } else if (event.key === "ArrowRight" && items.length > 1) {
        event.preventDefault();
        onIndexChange((safeIndex + 1) % items.length);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items.length, safeIndex, onClose, onIndexChange]);

  if (!current || typeof window === "undefined") return null;

  const dims = imageDims && imageDims.id === current.id ? `${imageDims.width} × ${imageDims.height}` : null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${current.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[3px] sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="animate-pop flex max-h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-pop">
        {/* Top bar: file badge, name, metadata, multi-file nav, actions */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-semibold tracking-wide uppercase ${
                isPdf ? "bg-danger-soft text-danger" : "bg-accent-soft text-accent"
              }`}
            >
              {isPdf ? "PDF" : "Image"}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{current.name}</p>
              {current.size || dims ? (
                <p className="text-[11px] text-subtle">
                  {[current.size ? formatFileSize(current.size) : null, dims].filter(Boolean).join(" · ")}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {items.length > 1 ? (
              <div className="mr-1.5 flex items-center gap-0.5 rounded-lg border border-line bg-raised/60 p-0.5">
                <button
                  type="button"
                  aria-label="Previous file"
                  onClick={() => onIndexChange((safeIndex - 1 + items.length) % items.length)}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-panel hover:text-ink"
                >
                  <ChevronLeft size={14} strokeWidth={2.25} aria-hidden="true" />
                </button>
                <span className="px-1.5 font-mono text-[11px] font-medium text-muted tabular-nums">
                  {safeIndex + 1} / {items.length}
                </span>
                <button
                  type="button"
                  aria-label="Next file"
                  onClick={() => onIndexChange((safeIndex + 1) % items.length)}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-panel hover:text-ink"
                >
                  <ChevronRight size={14} strokeWidth={2.25} aria-hidden="true" />
                </button>
              </div>
            ) : null}

            {src ? (
              <>
                <a
                  href={src}
                  target="_blank"
                  rel="noreferrer"
                  title="Open in new tab"
                  aria-label="Open in new tab"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
                >
                  <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
                </a>
                <a
                  href={src}
                  download={current.name}
                  title="Download"
                  aria-label="Download"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
                >
                  <Download size={15} strokeWidth={2} aria-hidden="true" />
                </a>
              </>
            ) : null}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              title="Close (Esc)"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
            >
              <X size={16} strokeWidth={2.25} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Preview canvas */}
        <div className="flex min-h-[260px] flex-1 items-center justify-center overflow-auto bg-raised/55">
          {loading ? (
            <div className="flex flex-col items-center gap-2.5 py-16">
              <BrandMark size={24} spinning />
              <p className="text-xs text-muted">Loading preview…</p>
            </div>
          ) : !src ? (
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <FileText size={24} className="text-subtle" aria-hidden="true" />
              <p className="text-sm font-medium text-ink">Preview unavailable</p>
              <p className="text-xs text-muted">This file could not be loaded for preview.</p>
            </div>
          ) : isPdf ? (
            <iframe
              src={src}
              title={current.name}
              className="h-[74dvh] w-full bg-white"
            />
          ) : (
            <div className="flex w-full items-center justify-center p-4 sm:p-6">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={src}
                alt={current.name}
                onLoad={(event) => {
                  const img = event.currentTarget;
                  if (img.naturalWidth && img.naturalHeight) {
                    setImageDims({ id: current.id, width: img.naturalWidth, height: img.naturalHeight });
                  }
                }}
                className="max-h-[72dvh] max-w-full rounded-lg object-contain shadow-soft"
              />
            </div>
          )}
        </div>
      </div>
    </div>,
    window.document.body,
  );
}

/** Claude/ChatGPT-inspired full-pane drop overlay shown while dragging files over the chat panel. */
function DropOverlay() {
  return (
    <div
      aria-hidden="true"
      className="animate-pop pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-panel/88 backdrop-blur-[3px]"
    >
      <div className="flex flex-col items-center gap-2.5 px-6 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent shadow-soft">
          <Upload size={22} strokeWidth={2} />
        </span>
        <div>
          <p className="text-[15px] font-semibold tracking-tight text-ink">Drop files to attach</p>
          <p className="mt-0.5 text-xs text-muted">
            Images or PDFs · up to {MAX_ATTACHMENTS} files, {MAX_ATTACHMENT_BYTES / 1024 / 1024} MB each
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * The conversation panel. Centered welcome & composer on a new chat; focused full-width conversation once active.
 */
export function ChatConversation({
  above,
  userName,
  greetingSeed = 0,
  composerRef,
  docked = false,
}: {
  above?: ReactNode;
  userName?: string;
  greetingSeed?: number;
  composerRef?: RefObject<ChatComposerHandle | null>;
  docked?: boolean;
}) {
  const chat = useChatStudio();
  const empty = chat.messages.length === 0 && !chat.opening && !chat.pendingSubmission;
  const scrollerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight });
  }, [chat.messages, chat.busy, chat.pendingSubmission, chat.canContinue]);
  const design = useSyncExternalStore(subscribeBooth, getBooth, getServerBooth);
  const selection = useSyncExternalStore(subscribeSelection, getSelection, getServerSelection);
  const costing = useSyncExternalStore(subscribeCosting, getCosting, getServerCosting);
  const savedSimulation = useSyncExternalStore(subscribeSimulation, getSimulation, getServerSimulation);
  const job = useSyncExternalStore(subscribeJob, getJob, getServerJob);
  const loadState = useSyncExternalStore(subscribeJobLoadState, getJobLoadState, getServerJobLoadState);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [previewState, setPreviewState] = useState<{ items: PreviewFileItem[]; index: number } | null>(null);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    function clearDrag() {
      dragDepthRef.current = 0;
      setDraggingFiles(false);
    }
    window.addEventListener("dragend", clearDrag);
    window.addEventListener("blur", clearDrag);
    return () => {
      window.removeEventListener("dragend", clearDrag);
      window.removeEventListener("blur", clearDrag);
    };
  }, []);

  function hasDraggedFiles(event: DragEvent<HTMLElement>) {
    return Array.from(event.dataTransfer?.types ?? []).includes("Files");
  }

  function onDragEnter(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDraggingFiles(true);
  }

  function onDragOver(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!draggingFiles) setDraggingFiles(true);
  }

  function onDragLeave(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDraggingFiles(false);
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setDraggingFiles(false);
    const dropped = Array.from(event.dataTransfer.files ?? []);
    if (dropped.length > 0) {
      chat.addFiles(dropped);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }

  function onComposerPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pastedFiles = Array.from(event.clipboardData?.files ?? []);
    if (pastedFiles.length === 0) return;
    const pastedText = event.clipboardData?.getData("text/plain") ?? "";
    if (!pastedText) event.preventDefault();
    chat.addFiles(pastedFiles);
  }

  const skillInfo = skillById(chat.skill) ?? SKILLS[0];
  const liveSimulation = useMemo(() => readSimulation(chat.messages), [chat.messages]);
  const hasReferenceFile = useMemo(
    () => chat.messages.some((message) => message.role === "user" && message.parts.some((part) => part.type === "file")),
    [chat.messages],
  );
  const hasPricedCosts = costing.extras.length > 0 || Object.keys(costing.overrides).length > 0 || design.parts.length > 0;
  const nextAction =
    !empty && !loadState.workLoading && !chat.busy && !chat.questionOpen && !chat.stopped && !chat.error && chat.providerReady
      ? nextSkillAction({
          skill: chat.skill,
          hasSimulation: Boolean(liveSimulation.image || savedSimulation || chat.activeHasSimulation),
          hasPricedCosts,
          partCount: design.parts.length,
          assembled: Boolean(design.assembled),
          hasReview: Boolean(design.review),
          hasReferenceFile,
        })
      : null;

  const mentions = useMemo(() => describeSelection(design, selection), [design, selection]);

  const trigger = useMemo(() => {
    const before = chat.text.slice(0, caret);
    const match = /(^|\s)@([^\s@]*)$/.exec(before);
    return match ? { start: before.length - match[2].length - 1, query: match[2] } : null;
  }, [chat.text, caret]);
  const options = useMemo(() => (trigger ? mentionOptions(design, trigger.query) : []), [design, trigger]);
  const pickerOpen = trigger !== null && dismissed !== trigger.start && options.length > 0;
  const activeIndex = Math.min(active, Math.max(options.length - 1, 0));

  function removeMention(mention: Mention) {
    setSelection(selection.filter((id) => !mention.ids.includes(id)));
  }

  function chooseOption(option: MentionOption) {
    if (!trigger) return;
    const before = chat.text.slice(0, trigger.start);
    const after = chat.text.slice(caret);
    const inserted = `@${option.label} `;
    chat.setText(before + inserted + after);
    setSelection([...selection, ...option.ids]);
    const position = before.length + inserted.length;
    requestAnimationFrame(() => {
      const field = textareaRef.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(position, position);
      setCaret(position);
    });
  }

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (pickerOpen && trigger) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((activeIndex + step + options.length) % options.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        chooseOption(options[activeIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(trigger.start);
        return;
      }
    }
    chat.onComposerKeyDown(event);
  }

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Put the ready-made message in the box (above anything already typed), switch to pricing, and open the file picker if none is attached yet.
  function applyStarter(id: string, prompt: string) {
    chat.setSkill("pricing");
    setJob({ sourceKind: id === "3d" ? "3d_file" : id === "simulation" || id === "technical" ? id : "description" });
    const current = chat.text.trim();
    const alreadyThere = STARTERS.some((item) => current.startsWith(item.prompt.slice(0, 40)));
    chat.setText(current && !alreadyThere ? `${prompt}\n\n${current}` : prompt);
    requestAnimationFrame(() => {
      const field = textareaRef.current;
      if (field) {
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
        field.scrollTop = field.scrollHeight;
      }
      if (chat.attachments.length === 0) fileInputRef.current?.click();
    });
  }

  function startSimulation() {
    chat.setSkill("simulation");
    setJob({ sourceKind: "description" });
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }

  useEffect(() => {
    if (!composerRef) return;
    composerRef.current = {
      focus: () => {
        requestAnimationFrame(() => {
          textareaRef.current?.focus();
        });
      },
      startBrief: (kind = "technical") => {
        const starter = STARTERS.find((item) => item.id === kind) ?? STARTERS[0];
        if (starter) applyStarter(starter.id, starter.prompt);
      },
      startSimulation,
    };
    return () => {
      composerRef.current = null;
    };
  });

  const canSend =
    chat.providerReady &&
    !chat.submitting &&
    (!chat.busy || (chat.questionOpen && !chat.replying)) &&
    (chat.text.trim().length > 0 || chat.attachments.length > 0);

  const composer = (
    <form onSubmit={chat.submit} className="relative">
      {pickerOpen ? (
        <ul
          role="listbox"
          aria-label="Mention a piece"
          className="animate-pop absolute right-0 bottom-full left-0 z-20 mb-2 max-h-64 origin-bottom overflow-auto rounded-xl border border-line bg-panel p-1.5 shadow-pop"
        >
          <li className="eyebrow px-2.5 pt-1 pb-1.5">Mention a piece</li>
          {options.map((option, index) => (
            <li key={option.id} role="option" aria-selected={index === activeIndex}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => chooseOption(option)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${index === activeIndex ? "bg-raised text-ink" : "text-ink hover:bg-raised"}`}
              >
                <span
                  className={`h-3 w-3 shrink-0 rounded-full border border-line ${option.kind === "group" ? "ring-2 ring-accent/30" : ""}`}
                  style={{ background: option.color ?? "#c5d2f6" }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate font-medium">{option.label}</span>
                <span className="font-mono text-[11px] text-muted">{option.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div
        className={`rounded-[22px] border bg-panel transition-all ${
          draggingFiles
            ? "border-accent shadow-[0_6px_24px_-6px_rgb(57_148_209/0.24),0_0_0_3px_var(--accent-soft)]"
            : "border-line shadow-[0_2px_14px_-3px_rgb(12_39_133/0.07),0_1px_2px_rgb(12_39_133/0.04)] focus-within:border-accent-line focus-within:shadow-[0_6px_24px_-6px_rgb(43_130_196/0.16),0_0_0_3px_var(--accent-soft)]"
        }`}
      >
        {chat.attachments.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5 px-3.5 pt-3">
            {chat.attachments.map(({ id, file }, index) => (
              <AttachmentChip
                key={id}
                file={file}
                onPreview={() =>
                  setPreviewState({
                    items: chat.attachments.map((item) => ({
                      id: item.id,
                      name: item.file.name,
                      mediaType: item.file.type || "image/png",
                      size: item.file.size,
                      file: item.file,
                    })),
                    index,
                  })
                }
                onRemove={() => chat.removeFile(id)}
              />
            ))}
          </ul>
        ) : null}
        {mentions.length > 0 ? (
          <div className="px-3.5 pt-3">
            <MentionChips mentions={mentions} onRemove={removeMention} />
          </div>
        ) : null}
        <textarea
          ref={textareaRef}
          value={chat.text}
          onChange={(event) => {
            chat.setText(event.target.value);
            setCaret(event.target.selectionStart);
            setActive(0);
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={onComposerKeyDown}
          onPaste={onComposerPaste}
          rows={empty ? (chat.text.length > 160 ? 6 : 3) : 2}
          placeholder={
            mentions.length > 0
              ? "Say what to change on the selected piece"
              : empty
                ? skillInfo.placeholder
                : chat.skill === "pricing"
                  ? "Add a detail, or say what to change in the price…"
                  : chat.skill === "simulation"
                    ? "Describe a render or what to adjust in the simulation…"
                    : chat.skill === "assemble"
                      ? "Adjust how pieces sit in 3D, or re-run assembly…"
                      : chat.skill === "check"
                        ? "Ask the foreman to re-check or focus on a detail…"
                        : chat.skill === "assistant"
                          ? "Ask about a client's phone, location, sizes, old chats, or past mistakes…"
                          : "Add or adjust elements, sizes, materials, or costs. @ to mention a piece"
          }
          aria-describedby="composer-hint"
          className="w-full resize-none bg-transparent px-4 pt-3.5 pb-1.5 text-[14px] leading-[1.5] font-normal text-ink outline-none placeholder:text-subtle"
        />
        <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <label
              title="Attach a PDF, technical sheet, or image"
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-raised hover:text-ink"
            >
              <Paperclip size={14} strokeWidth={2} aria-hidden="true" />
              <span className="sr-only">Attach a file</span>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPT}
                multiple
                className="sr-only"
                onChange={(event) => {
                  chat.addFiles(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />
            </label>
            <SkillMenu skill={chat.skill} onChange={chat.setSkill} imageKeyMissing={chat.imageKeyMissing} />
            <ClientPicker
              value={job.client}
              onChange={(client) => setJob({ client, margin: clientMarginFor(client) })}
              side="top"
              variant="composer"
            />
            <ModelPicker side="top" align="left" variant="ghost" imageFocus={chat.skill === "simulation"} />
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {chat.submitting ? (
              <button
                type="button"
                disabled
                aria-label="Sending"
                title="Sending…"
                className="flex h-8 w-8 cursor-wait items-center justify-center rounded-full border border-accent-line bg-accent-soft text-accent"
              >
                <BrandMark size={14} spinning />
              </button>
            ) : chat.busy && !(chat.questionOpen && !chat.replying) ? (
              <button
                type="button"
                aria-label="Stop"
                title="Stop (Esc)"
                onClick={chat.stop}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-danger/35 bg-danger-soft text-danger transition-colors hover:bg-danger hover:text-white"
              >
                <Square size={10} fill="currentColor" strokeWidth={0} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                aria-label="Send"
                title="Send (Enter)"
                disabled={!canSend}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-on-accent shadow-soft transition-all hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-raised disabled:text-subtle disabled:shadow-none"
              >
                <ArrowUp size={15} strokeWidth={2.5} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
      <p id="composer-hint" className="sr-only">
        Enter to send, Shift+Enter for a new line
      </p>
      {chat.attachError ? (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-danger">
          <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          {chat.attachError}
        </p>
      ) : null}
      {!chat.providerReady ? (
        <p className="mt-2 px-1 text-xs text-muted">The selected model has no key yet. Pick another model, or add its key to .env.local.</p>
      ) : null}
      {chat.imageKeyMissing && chat.skill === "simulation" ? (
        <p className="mt-2 px-1 text-xs text-muted">
          Add <span className="font-mono">{providerById("google")?.env ?? "GOOGLE_GENERATIVE_AI_API_KEY"}</span> to .env.local and restart to generate or edit a simulation picture.
        </p>
      ) : null}
    </form>
  );

  if (!chat.ready || chat.opening) {
    return (
      <section className="flex h-full min-h-0 flex-col items-center justify-center gap-3 px-4" aria-busy="true">
        <BrandMark size={26} spinning />
        <p className="text-sm text-muted">{chat.opening ? "Opening the chat…" : "Loading chats…"}</p>
      </section>
    );
  }

  if (empty) {
    const greeting = emptyChatGreeting({
      skill: chat.skill,
      userName,
      seed: greetingSeed + hashSeed(chat.activeId),
      hour: null,
    });
    return (
      <section
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className="relative flex h-full min-h-0 flex-col bg-bg"
      >
        {draggingFiles ? <DropOverlay /> : null}
        <div className={`flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto ${docked ? "px-4 py-6" : "px-6 py-10"}`}>
          <div className="w-full max-w-[660px]">
            <div className={`flex items-center justify-center text-center ${docked ? "mb-4 gap-2.5" : "mb-6 gap-3"}`}>
              <BrandMark size={docked ? 28 : 36} />
              <h1
                style={{ fontOpticalSizing: "auto", fontVariationSettings: '"SOFT" 45' }}
                className={`font-display ${docked ? "text-[21px]" : "text-[27px]"} leading-tight font-medium tracking-[-0.015em] text-brand-navy dark:text-ink`}
              >
                {greeting}
              </h1>
            </div>
            {above ? <div className="mb-2.5 flex flex-wrap items-center gap-1.5">{above}</div> : null}
            {composer}
            <PromptStarters
              centered
              label="Start from"
              onPick={applyStarter}
              onStartSimulation={startSimulation}
            />
            {chat.error ? (
              <p className="mt-3 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-danger">
                <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                {chat.error.message}
              </p>
            ) : null}
          </div>
        </div>
        <p className={`shrink-0 text-center text-xs text-subtle ${docked ? "px-4 pb-3.5" : "px-6 pb-5"}`}>{skillInfo.emptyHint}</p>
        {previewState ? (
          <FilePreviewDialog
            items={previewState.items}
            index={previewState.index}
            onIndexChange={(next) => setPreviewState((current) => (current ? { ...current, index: next } : null))}
            onClose={() => setPreviewState(null)}
          />
        ) : null}
      </section>
    );
  }

  return (
    <section
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="relative flex h-full min-h-0 flex-col bg-bg"
    >
      {draggingFiles ? <DropOverlay /> : null}
      <div ref={scrollerRef} className={`min-h-0 flex-1 overflow-auto ${docked ? "px-4" : "px-6"}`}>
        <div className={`mx-auto w-full max-w-3xl ${docked ? "space-y-3.5 py-3.5" : "space-y-4 py-5"}`}>
          {chat.messages.map((message) => {
            if (message.role !== "user") {
              return (
                <AssistantMessage
                  key={message.id}
                  message={message}
                  docked={docked}
                  live={chat.busy && !chat.submitting && !chat.questionOpen && message === chat.messages.at(-1)}
                  openPanel={chat.openPanel}
                  onAnswer={chat.answerQuestion}
                />
              );
            }
            const fileItems: PreviewFileItem[] = [];
            const textParts: string[] = [];
            message.parts.forEach((part, index) => {
              if (part.type === "text" && part.text.trim()) {
                textParts.push(part.text);
              } else if (part.type === "file") {
                const isPdf = part.mediaType === "application/pdf";
                fileItems.push({
                  id: `${message.id}-file-${index}`,
                  name: part.filename ?? (isPdf ? "Document.pdf" : "Reference image"),
                  mediaType: part.mediaType || (isPdf ? "application/pdf" : "image/png"),
                  url: part.url,
                });
              }
            });
            const msgMentions = readMentions(message.metadata);
            return (
              <div key={message.id} className="animate-rise ml-auto flex max-w-[88%] flex-col items-end gap-2">
                {fileItems.length > 0 ? (
                  <div className="flex flex-wrap justify-end gap-2">
                    {fileItems.map((item, idx) => (
                      <MessageFileCard
                        key={item.id}
                        item={item}
                        docked={docked}
                        onPreview={() => setPreviewState({ items: fileItems, index: idx })}
                      />
                    ))}
                  </div>
                ) : null}
                {textParts.length > 0 || msgMentions.length > 0 ? (
                  <article
                    className={`w-fit max-w-full space-y-1.5 rounded-2xl bg-raised font-normal break-words text-ink ${
                      docked ? "px-3.5 py-2 text-[13.5px] leading-[1.48]" : "px-4 py-2.5 text-[14px] leading-[1.52]"
                    }`}
                  >
                    <MentionChips mentions={msgMentions} />
                    {textParts.map((textChunk, index) => (
                      <p key={index} className="whitespace-pre-wrap">
                        {textChunk}
                      </p>
                    ))}
                  </article>
                ) : null}
              </div>
            );
          })}
          {chat.pendingSubmission && (chat.pendingSubmission.text.trim() || chat.pendingSubmission.files.length > 0 || chat.pendingSubmission.mentions.length > 0) ? (
            <div className="animate-rise ml-auto flex max-w-[88%] flex-col items-end gap-2">
              {chat.pendingSubmission.files.length > 0 ? (
                <div className="flex flex-wrap justify-end gap-2">
                  {chat.pendingSubmission.files.map((item, idx) => (
                    <MessageFileCard
                      key={item.id}
                      item={item}
                      docked={docked}
                      onPreview={() => setPreviewState({ items: chat.pendingSubmission!.files, index: idx })}
                    />
                  ))}
                </div>
              ) : null}
              {chat.pendingSubmission.text.trim() || chat.pendingSubmission.mentions.length > 0 ? (
                <article
                  className={`w-fit max-w-full space-y-1.5 rounded-2xl bg-raised font-normal break-words text-ink ${
                    docked ? "px-3.5 py-2 text-[13.5px] leading-[1.48]" : "px-4 py-2.5 text-[14px] leading-[1.52]"
                  }`}
                >
                  <MentionChips mentions={chat.pendingSubmission.mentions} />
                  {chat.pendingSubmission.text.trim() ? <p className="whitespace-pre-wrap">{chat.pendingSubmission.text}</p> : null}
                </article>
              ) : null}
            </div>
          ) : null}
          {chat.busy && !chat.questionOpen ? (
            <WorkingBar
              activity={
                chat.pendingSubmission?.phase === "preparing"
                  ? "Starting chat…"
                  : chat.pendingSubmission?.phase === "uploading"
                    ? "Uploading files…"
                    : chat.pendingSubmission?.phase === "continuing"
                      ? "Continuing…"
                      : chat.pendingSubmission?.phase === "sending"
                        ? "Sending…"
                        : currentActivity(chat.messages)
              }
              pulse={chat.pendingSubmission ? `pending:${chat.pendingSubmission.phase}` : progressPulse(chat.messages)}
              onStop={chat.submitting ? undefined : chat.stop}
            />
          ) : chat.stopped ? (
            <p className="flex items-center gap-2 px-1 text-[13px] text-muted">
              <CircleSlash size={13} className="shrink-0" aria-hidden="true" />
              Stopped. Changes made before you stopped are kept.
            </p>
          ) : chat.canContinue ? (
            <div className="animate-rise flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent-line bg-panel px-3.5 py-2.5 shadow-soft">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-ink">Paused before finishing</p>
                <p className="text-xs text-muted">Progress so far is saved. Continue from where it stopped, or send a new message.</p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={chat.dismissContinue}
                  className="rounded-lg border border-line bg-raised px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-panel hover:text-ink"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={!chat.providerReady}
                  onClick={() => void chat.continueReply()}
                  className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Continue
                  <ArrowRight size={13} strokeWidth={2.25} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : nextAction ? (
            <div className="animate-rise flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel px-3.5 py-2.5 shadow-soft">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-ink">Next step · {skillById(nextAction.skill)?.label}</p>
                <p className="text-xs text-muted">{nextAction.hint}</p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {nextAction.secondary && chat.imageReady ? (
                  <button
                    type="button"
                    onClick={() => void chat.runSkill(nextAction.secondary!.skill, nextAction.secondary!.prompt)}
                    className="flex items-center gap-1.5 rounded-lg border border-line-strong bg-raised px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-panel"
                  >
                    <Sparkles size={12} strokeWidth={2.25} aria-hidden="true" />
                    {nextAction.secondary.label}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void chat.runSkill(nextAction.skill, nextAction.prompt)}
                  className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover"
                >
                  {nextAction.label}
                  <ArrowRight size={13} strokeWidth={2.25} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
          {chat.error ? (
            <p className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-danger">
              <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              {chat.error.message}
            </p>
          ) : null}
        </div>
      </div>
      <div className={`shrink-0 ${docked ? "px-3.5 pb-3.5" : "px-6 pb-4"}`}>
        <div className="mx-auto w-full max-w-3xl">{composer}</div>
      </div>
      {previewState ? (
        <FilePreviewDialog
          items={previewState.items}
          index={previewState.index}
          onIndexChange={(next) => setPreviewState((current) => (current ? { ...current, index: next } : null))}
          onClose={() => setPreviewState(null)}
        />
      ) : null}
    </section>
  );
}

/** Tools the user does not need a line for, named only while they run. */
const QUIET_TOOLS: Record<string, string> = {
  getDesign: "Reading the design…",
  listCatalog: "Checking the catalog…",
  listTemplates: "Checking the templates…",
};

const WORKING_LABEL: Record<string, string> = {
  ...QUIET_TOOLS,
  ...Object.fromEntries(Object.entries(DOCUMENT_TOOLS).map(([name, labels]) => [name, labels.working])),
  suggestCosts: "Pricing the job…",
  priceBoards: "Pricing the boards…",
  editCosts: "Changing the cost…",
  groupSections: "Building the quotation…",
  nameItems: "Renaming items…",
  generateStandImage: "Generating the simulation…",
  lookupClient: "Looking up client in database…",
  searchPastChats: "Searching past chats…",
  readPastChat: "Reading past chat…",
  saveLesson: "Saving lesson to studio memory…",
};

/** If nothing new arrives for this long, the user is reminded they can stop. */
const QUIET_MS = 20_000;

type StepState = "working" | "done" | "failed" | "stopped";
type Step = { label: string; state: StepState; action?: { label: string; onClick: () => void } };
type MessagePart = UIMessage["parts"][number];

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

/** One finished or running tool call, as a line the user can read. */
function describeStep(part: MessagePart, live: boolean, openPanel: (panel: ChatPanel) => void): Step | null {
  if (!isToolUIPart(part)) return null;
  const name = getToolName(part);
  if (name === "askUser" || name in QUIET_TOOLS) return null;
  if (part.state === "output-error") return { label: part.errorText || "This step failed.", state: "failed" };
  if (part.state !== "output-available") {
    const label = WORKING_LABEL[name] ?? "Working…";
    return live ? { label, state: "working" } : { label: `${label.replace(/…$/, "")}, stopped`, state: "stopped" };
  }
  const output = (part.output ?? {}) as ToolOutput;
  if (output.error) return { label: output.error, state: "failed" };
  if (output.deferred) return null;
  const viewPrice = { label: "View price", onClick: () => openPanel("cost") };

  if (name === "generateStandImage") return { label: "Simulation ready", state: "done", action: { label: "View simulation", onClick: () => openPanel("simulation") } };
  if (name === "priceBoards") {
    return { label: `Boards priced · ${formatCents(output.totalCents ?? 0)}`, state: "done", action: viewPrice };
  }
  if (name === "nameItems") {
    return { label: "Items renamed", state: "done", action: viewPrice };
  }
  if (name === "suggestCosts") {
    const count = Array.isArray(output.suggestions) ? output.suggestions.length : 0;
    if (count === 0) return { label: "Nothing new to price", state: "done" };
    const estimated = output.estimated ? ` · ${output.estimated} estimated` : "";
    return { label: `${plural(count, "cost line")} priced · ${formatCents(output.totalCents ?? 0)}${estimated}`, state: "done", action: viewPrice };
  }
  if (name === "editCosts") {
    const count = output.done?.length ?? 0;
    return count > 0 ? { label: `${plural(count, "cost line")} changed`, state: "done", action: viewPrice } : { label: "No cost line changed", state: "failed" };
  }
  if (name === "groupSections") {
    const rows = Array.isArray(output.sections) ? output.sections.length : 0;
    return { label: `Quotation built · ${plural(rows, "row")}`, state: "done", action: viewPrice };
  }
  if (name === "arrangeParts" || name === "assemble" || name === "assembleSections") {
    const problems = (output.check?.overlaps?.length ?? 0) + (output.check?.floating?.length ?? 0);
    const rejected = output.rejected?.length ?? 0;
    const placed = output.placed ?? 0;
    const notes = [`${plural(placed, "piece")} placed`, rejected ? `${rejected} not placed` : "", problems ? `${plural(problems, "fix", "fixes")} needed` : ""].filter(Boolean);
    const label = `${placed > 0 ? "Stand assembled" : "Nothing placed"} · ${notes.join(" · ")}`;
    return {
      label: name === "assemble" || name === "assembleSections" ? withDuration(label, output.ms) : label,
      state: placed > 0 ? "done" : "failed",
      action: placed > 0 ? { label: "View 3D", onClick: () => openPanel("edit") } : undefined,
    };
  }
  if (name === "inspect") {
    const findings = output.inspection?.findings?.length ?? 0;
    return { label: inspectionLine(findings, output.ms), state: "done", action: { label: "View checks", onClick: () => openPanel("checks") } };
  }
  if (name === "addJobMaterial") {
    const input = part.input as { name?: unknown } | undefined;
    const material = typeof input?.name === "string" && input.name.trim() ? input.name.trim() : "new sheet";
    return { label: `Material added by estimate · ${material}`, state: "done" };
  }
  if (name === "lookupClient") {
    const raw = part.output as { clients?: Array<{ name?: string }> } | undefined;
    const count = Array.isArray(raw?.clients) ? raw.clients.length : 0;
    const label =
      count === 1 && raw?.clients?.[0]?.name
        ? `Checked client · ${raw.clients[0].name}`
        : count > 1
          ? `Checked ${count} clients`
          : "Checked clients database";
    return { label, state: "done" };
  }
  if (name === "searchPastChats") {
    const raw = part.output as { chats?: unknown[]; quotations?: unknown[] } | undefined;
    const chatCount = Array.isArray(raw?.chats) ? raw.chats.length : 0;
    const quoteCount = Array.isArray(raw?.quotations) ? raw.quotations.length : 0;
    const bits = [
      chatCount > 0 ? plural(chatCount, "past chat") : "",
      quoteCount > 0 ? plural(quoteCount, "quotation") : "",
    ].filter(Boolean);
    return { label: bits.length ? `Found ${bits.join(" · ")}` : "Searched past chats", state: "done" };
  }
  if (name === "readPastChat") {
    const raw = part.output as { title?: string } | undefined;
    return { label: raw?.title ? `Read past chat · ${raw.title}` : "Read past chat", state: "done" };
  }
  if (name === "saveLesson") {
    const raw = part.output as { duplicate?: boolean; lesson?: { scope?: string; clientName?: string } } | undefined;
    const scopeLabel = raw?.lesson?.scope === "client" && raw.lesson.clientName ? raw.lesson.clientName : "shop memory";
    return { label: raw?.duplicate ? `Already in ${scopeLabel}` : `Saved lesson to ${scopeLabel}`, state: "done" };
  }
  const labels = DOCUMENT_TOOLS[name];
  if (!labels) return null;
  const errors = output.issues?.filter((issue) => issue.severity === "error").length ?? 0;
  const skipped = (output.locked?.length ?? 0) + (output.missing?.length ?? 0);
  const boards = output.boards?.length
    ? output.boards.map((board) => `${board.unit === "board" ? plural(board.boards, "board") : `${board.boards} m²`} ${formatCents(board.totalCents)}`).join(", ")
    : "";
  const notes = [output.ids && labels.panel ? String(output.ids.length) : "", boards, errors ? plural(errors, "error") : "", skipped ? `${skipped} skipped` : ""].filter(Boolean);
  return {
    label: [labels.done, ...notes].join(" · "),
    state: errors > 0 ? "failed" : "done",
    action: labels.panel ? { label: "View elements", onClick: () => openPanel(labels.panel!) } : viewPrice,
  };
}

type Segment =
  | { kind: "text"; key: string; text: string }
  | { kind: "steps"; key: string; steps: Step[] }
  | { kind: "thinking"; key: string; text: string; live: boolean }
  | { kind: "question"; key: string; part: MessagePart };

/** A reply: its text, with each run of tool calls folded into one group. Questions stay as their own card. */
function AssistantMessage({
  message,
  live,
  docked = false,
  openPanel,
  onAnswer,
}: {
  message: UIMessage;
  live: boolean;
  docked?: boolean;
  openPanel: (panel: ChatPanel) => void;
  onAnswer: (toolCallId: string, output: AskUserOutput) => Promise<void>;
}) {
  const segments: Segment[] = [];
  message.parts.forEach((part, index) => {
    if (part.type === "text") {
      if (part.text.trim()) segments.push({ kind: "text", key: `text-${index}`, text: part.text });
      return;
    }
    if (part.type === "reasoning") {
      if (part.text.trim()) segments.push({ kind: "thinking", key: `thinking-${index}`, text: part.text.trim(), live: live && part.state === "streaming" });
      return;
    }
    if (isToolUIPart(part) && getToolName(part) === "askUser") {
      segments.push({ kind: "question", key: part.toolCallId, part });
      return;
    }
    const step = describeStep(part, live, openPanel);
    if (!step) return;
    const last = segments.at(-1);
    if (last?.kind === "steps") last.steps.push(step);
    else segments.push({ kind: "steps", key: `steps-${index}`, steps: [step] });
  });
  if (segments.length === 0) return null;
  return (
    <article className={`animate-rise space-y-2.5 px-1 font-normal text-ink ${docked ? "text-[13.5px] leading-[1.52]" : "text-[14px] leading-[1.55]"}`}>
      {segments.map((segment) => {
        if (segment.kind === "text") return <ReplyText key={segment.key} text={segment.text} docked={docked} />;
        if (segment.kind === "thinking") return <Thinking key={segment.key} text={segment.text} live={segment.live} />;
        if (segment.kind === "question" && isToolUIPart(segment.part)) {
          const toolCallId = segment.part.toolCallId;
          return <QuestionCard key={segment.key} part={segment.part} onAnswer={(output) => onAnswer(toolCallId, output)} />;
        }
        if (segment.kind === "steps") return <StepGroup key={segment.key} steps={segment.steps} />;
        return null;
      })}
    </article>
  );
}

/** The model's summarized thinking. The latest line shows while it thinks; open it to read all of it. */
function Thinking({ text, live }: { text: string; live: boolean }) {
  const latest = text.split("\n").findLast((line) => line.trim())?.trim() ?? "";
  return (
    <details className="group/thinking">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[13px] leading-5 text-muted marker:hidden [&::-webkit-details-marker]:hidden">
        {live ? <BrandMark size={15} spinning /> : <Brain size={13} className="shrink-0" aria-hidden="true" />}
        <span className="shrink-0 font-medium">{live ? "Thinking" : "Thought"}</span>
        <span className="min-w-0 truncate text-subtle group-open/thinking:hidden">{latest}</span>
        <ChevronRight size={12} className="shrink-0 text-subtle transition-transform group-open/thinking:rotate-90" aria-hidden="true" />
      </summary>
      <p className="mt-1.5 ml-1.5 max-h-72 overflow-y-auto border-l border-line pl-3.5 text-[13px] leading-5 whitespace-pre-wrap text-muted">{text}</p>
    </details>
  );
}

/** Several steps in a row show as one line: what is happening now, or how it ended. Open it to see each step. */
function StepGroup({ steps }: { steps: Step[] }) {
  if (steps.length === 1) return <StepLine step={steps[0]} />;
  const headline = steps.findLast((step) => step.state === "working") ?? steps.find((step) => step.state === "failed") ?? steps.at(-1)!;
  const action = steps.findLast((step) => step.action)?.action;
  return (
    <details className="group/steps">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] leading-5 font-normal text-muted marker:hidden [&::-webkit-details-marker]:hidden">
        <StepIcon state={headline.state} />
        <span className={headline.state === "failed" ? "font-medium text-danger" : ""}>{headline.label}</span>
        <span className="flex items-center gap-0.5 text-subtle">
          {plural(steps.length, "step")}
          <ChevronRight size={12} className="transition-transform group-open/steps:rotate-90" aria-hidden="true" />
        </span>
        {action ? (
          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              action.onClick();
            }}
            className="font-semibold text-accent hover:underline"
          >
            {action.label}
          </button>
        ) : null}
      </summary>
      <div className="mt-1.5 ml-1.5 space-y-1 border-l border-line pl-3.5">
        {steps.map((step, index) => (
          <StepLine key={index} step={{ ...step, action: undefined }} />
        ))}
      </div>
    </details>
  );
}

function StepIcon({ state }: { state: StepState }) {
  if (state === "working") return <BrandMark size={15} spinning />;
  if (state === "failed") return <AlertCircle size={13} className="shrink-0 text-danger" aria-hidden="true" />;
  if (state === "stopped") return <CircleSlash size={13} className="shrink-0" aria-hidden="true" />;
  return <CheckCircle2 size={13} className="shrink-0 text-success" aria-hidden="true" />;
}

/** One line for something the assistant did: what happened, and a link to see it. */
function StepLine({ step }: { step: Step }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] leading-5 font-normal text-muted">
      <StepIcon state={step.state} />
      <span className={step.state === "failed" ? "font-medium text-danger" : ""}>{step.label}</span>
      {step.action ? (
        <button type="button" onClick={step.action.onClick} className="font-semibold text-accent hover:underline">
          {step.action.label}
        </button>
      ) : null}
    </p>
  );
}

/** What the assistant is doing right now, in words. */
function currentActivity(messages: UIMessage[]) {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return "Reading your message…";
  const part = last.parts.findLast((item) => item.type === "text" || item.type === "reasoning" || isToolUIPart(item));
  if (!part) return "Thinking…";
  if (part.type === "reasoning") return "Thinking…";
  if (part.type === "text") return "Writing the reply…";
  if (isToolUIPart(part) && part.state !== "output-available" && part.state !== "output-error") return WORKING_LABEL[getToolName(part)] ?? "Working…";
  return "Deciding the next step…";
}

/** Changes whenever the reply moves forward, so a quiet stretch can be noticed. */
function progressPulse(messages: UIMessage[]) {
  const last = messages.at(-1);
  if (!last) return "0";
  const tail = last.parts.at(-1);
  const progress = !tail ? "" : tail.type === "text" || tail.type === "reasoning" ? tail.text.length : isToolUIPart(tail) ? tail.state : tail.type;
  return `${messages.length}:${last.parts.length}:${progress}`;
}

function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Shown while a reply runs: what is happening, for how long, and a way to stop it. */
function WorkingBar({ activity, pulse, onStop }: { activity: string; pulse: string; onStop?: () => void }) {
  const now = useNow();
  const [started] = useState(now);
  const [seen, setSeen] = useState({ pulse, at: now });
  if (seen.pulse !== pulse) setSeen({ pulse, at: now });
  const quiet = now - seen.at > QUIET_MS;
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-line bg-panel/80 px-3 py-2 text-[13px] text-muted shadow-soft">
      <BrandMark size={18} spinning />
      <span role="status" className="font-medium text-ink">
        {activity}
      </span>
      <span className="font-mono text-[12px] text-subtle tabular-nums">{clock(Math.max(0, Math.floor((now - started) / 1000)))}</span>
      {quiet ? <span className="text-xs text-subtle">Still working. You can stop at any time.</span> : null}
      {onStop ? (
        <button type="button" onClick={onStop} className="ml-auto flex items-center gap-1.5 rounded-md border border-line px-2 py-0.5 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-ink">
          <Square size={8} fill="currentColor" strokeWidth={0} aria-hidden="true" />
          Stop
        </button>
      ) : null}
    </div>
  );
}

function MentionChips({
  mentions,
  onRemove,
  onAccent = false,
}: {
  mentions: Mention[];
  onRemove?: (mention: Mention) => void;
  onAccent?: boolean;
}) {
  if (mentions.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {mentions.map((mention) => (
        <li
          key={mention.id}
          title={mention.kind === "group" ? `${mention.ids.length} pieces` : mention.label}
          className={`flex max-w-full items-center gap-1.5 rounded-full py-0.5 pr-1 pl-2 text-xs font-medium ${
            onAccent ? "bg-white/20 text-white" : "border border-accent-line bg-accent-soft text-accent"
          } ${onRemove ? "" : "pr-2"}`}
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${mention.kind === "group" ? "ring-2 ring-current/30" : ""}`}
            style={{ background: mention.color ?? "currentColor" }}
            aria-hidden="true"
          />
          <span className="truncate">{mention.label}</span>
          {mention.kind === "group" ? <span className="shrink-0 opacity-70">· {mention.ids.length}</span> : null}
          {onRemove ? (
            <button
              type="button"
              aria-label={`Stop talking about ${mention.label}`}
              onClick={() => onRemove(mention)}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-accent/15"
            >
              <X size={11} strokeWidth={2.5} aria-hidden="true" />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function createId() {
  return crypto.randomUUID();
}

/** Where this request's files were uploaded, by file name. Only string paths are kept. */
function storedPaths(body: unknown): Record<string, string> {
  if (!body || typeof body !== "object" || !("files" in body)) return {};
  const files = body.files;
  if (!files || typeof files !== "object") return {};
  return Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}
