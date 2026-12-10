"use client";

import {
  Aperture,
  BookOpen,
  Box,
  Boxes,
  Calculator,
  Check,
  ChevronRight,
  Eraser,
  FileText,
  FolderOpen,
  Grid2x2,
  Lamp,
  LayoutGrid,
  LayoutTemplate,
  Lightbulb,
  ListChecks,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Receipt,
  RectangleHorizontal,
  Ruler,
  Scissors,
  Search,
  SlidersHorizontal,
  Table2,
  TriangleAlert,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { BlenderLink } from "@/components/workspace/blender-link";
import { BrandMark } from "@/components/workspace/brand";
import { CheckPanel } from "@/components/workspace/check-panel";
import { CostPanel } from "@/components/workspace/cost-panel";
import {
  ChatConversation,
  ChatList,
  ChatProvider,
  DRAFT_CHAT_ID,
  readSimulation,
  useChatStudio,
  type ChatComposerHandle,
  type ChatPanel,
} from "@/components/workspace/chat-panel";
import { ClientPicker, type ChatClient } from "@/components/workspace/client-picker";
import { CuttingPreview } from "@/components/workspace/cutting-preview";
import { EditPanel } from "@/components/workspace/edit-panel";
import { ManualPricingPanel } from "@/components/workspace/manual-pricing/manual-pricing-panel";
import { ProfileMenu } from "@/components/workspace/profile-menu";
import { PreviewRoleBanner } from "@/components/workspace/preview-role-banner";
import { EditorToolbar } from "@/components/workspace/editor-toolbar";
import { DEFAULT_SNAP, type GizmoMode, type PickModifiers, type SnapSetting } from "@/components/workspace/editor-types";
import { NumberField, SelectField } from "@/components/workspace/fields";
import { DrawingsPreview, QuotePreview, SimulationPreview, type DrawingSheet } from "@/components/workspace/preview";
import { ProjectFiles } from "@/components/workspace/project-files";
import { SearchDialog } from "@/components/workspace/search-dialog";
import { SendQuoteDialog } from "@/components/workspace/send-quote-dialog";
import { StudioModal, type StudioModalId, type StudioUserAccount } from "@/components/workspace/studio-modal";
import { TemplatesPanel } from "@/components/workspace/templates-panel";
import { jobBrief } from "@/lib/ai/job-brief";
import { providerById } from "@/lib/ai/models";
import { readManualConfig } from "@/lib/manual-pricing/schema";
import { addModelFile } from "@/lib/files/add-model";
import type { OpenedProject } from "@/lib/files/project-file";
import { initStudioAccess } from "@/lib/studio/access";
import { getAssets, restoreAssets } from "@/lib/studio/assets";
import { clientMarginFor } from "@/lib/studio/clients";
import {
  ensureSimulationLoaded,
  getActiveProjectId,
  getJobLoadState,
  getServerJobLoadState,
  loadDesignAssets,
  loadDesignMeshes,
  subscribeJobLoadState,
} from "@/lib/studio/cloud";
import { getCosting, getServerCosting, setCosting, subscribeCosting } from "@/lib/studio/costing";
import { getJob, getServerJob, setJob, subscribeJob } from "@/lib/studio/job";
import {
  getBooth,
  getServerBooth,
  redoBooth,
  setBooth,
  subscribeBooth,
  undoBooth,
} from "@/lib/studio/local-booth";
import { saveMeshes } from "@/lib/studio/meshes";
import { getPriceBook, getServerPriceBook, subscribePriceBook } from "@/lib/studio/price-book";
import { issueQuote } from "@/lib/studio/quotes";
import { getSelection, getServerSelection, setSelection, subscribeSelection } from "@/lib/studio/selection";
import { getServerSimulation, getSimulation, subscribeSimulation } from "@/lib/studio/simulation";
import { seedCatalog } from "@/lib/systems/catalog";
import { applyCosting, type Costing } from "@/lib/systems/costing";
import type { PriceBook } from "@/lib/systems/materials";
import { compileDesign, type CompiledModel } from "@/lib/systems/modular/compile";
import {
  applyTransform,
  duplicateParts,
  editableIds,
  expandToGroups,
  groupParts,
  moveParts,
  removeParts,
  renameGroup,
  ungroupParts,
  updateParts,
  type Transform,
} from "@/lib/systems/modular/ops";
import { applyDesignPatch, createEmptyDesign, setBayKind } from "@/lib/systems/modular/patch";
import { produceDesign, type ProductionResult } from "@/lib/systems/modular/produce";
import { EDGES, type Bay, type DesignDocument, type EdgeId } from "@/lib/systems/modular/schema";
import { hasBlockingIssues } from "@/lib/systems/modular/validate";
import { clientSections, deriveQuoteTitle, quoteTotals } from "@/lib/systems/sections";
import type { Template, TemplateResult } from "@/lib/systems/templates";

function WorkspaceLoading({ label }: { label: string }) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-bg px-4" aria-busy="true">
      <BrandMark size={24} spinning />
      <p className="text-sm text-muted">{label}</p>
    </div>
  );
}

const EMPTY_MODEL: CompiledModel = {
  posts: [],
  beams: [],
  panels: [],
  openings: [],
  counters: [],
  fascias: [],
  spots: [],
  floor: null,
  parts: [],
};

const EMPTY_PRODUCTION: ProductionResult = {
  lines: [],
  cuts: [],
  stockLengthMm: 3000,
  bars: 0,
  panels: [],
  materials: [],
  cutting: { groups: [], bladeSummary: null },
  connectorCount: 0,
  printAreaM2: 0,
  floorAreaM2: 0,
  laborHours: 0,
  subtotalCents: 0,
  issues: [],
};

const Viewport = dynamic(() => import("@/components/workspace/viewport"), {
  ssr: false,
  loading: () => <WorkspaceLoading label="Loading 3D viewport…" />,
});

type ViewMode = "perspective" | "plan" | "front" | "render";
type WorkspaceTab = "price" | "quote" | "simulation" | "model" | "boards" | "drawings" | "checks";
type DrawerTool = "edit" | "templates" | "booth";

const VIEW_LABEL: Record<ViewMode, string> = {
  perspective: "3D",
  plan: "Top",
  front: "Front",
  render: "Render",
};

const VIEW_ICON: Record<ViewMode, LucideIcon> = {
  perspective: Box,
  plan: Grid2x2,
  front: RectangleHorizontal,
  render: Aperture,
};

const DRAWER_TABS: { id: DrawerTool; label: string; Icon: LucideIcon }[] = [
  { id: "edit", label: "Elements", Icon: SlidersHorizontal },
  { id: "templates", label: "Templates", Icon: LayoutTemplate },
  { id: "booth", label: "Frame", Icon: Box },
];

const BAY_DOT: Record<Bay["kind"], string> = {
  graphic: "bg-accent",
  solid: "bg-subtle",
  open: "border border-line-strong bg-panel",
  door: "bg-[#f0a43a]",
};

const EMPTY_IDS: string[] = [];

const TAB_LABEL: Record<WorkspaceTab, string> = {
  price: "Price",
  quote: "Quotation",
  simulation: "Simulation",
  model: "3D & Edit",
  boards: "Board Sheets",
  drawings: "Technical",
  checks: "Checks",
};

// --- Persisted layout stores (hydration-safe via useSyncExternalStore) ------------------------

function createBoolStore(key: string, fallback: boolean) {
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const read = () => {
    if (typeof window === "undefined") return fallback;
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw !== "false";
  };
  const write = (value: boolean) => {
    if (typeof window !== "undefined") window.localStorage.setItem(key, String(value));
    listeners.forEach((listener) => listener());
  };
  return { subscribe, read, write, server: () => fallback };
}

function createNumberStore(key: string, fallback: number, min: number, max: number) {
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const read = () => {
    if (typeof window === "undefined") return fallback;
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clamp(parsed) : fallback;
  };
  const write = (value: number) => {
    const next = clamp(value);
    if (typeof window !== "undefined") window.localStorage.setItem(key, String(next));
    listeners.forEach((listener) => listener());
  };
  return { subscribe, read, write, server: () => fallback, fallback, min, max };
}

const sidebarStore = createBoolStore("proink.sidebarOpen", true);
const railStore = createBoolStore("proink.railOpen", true);
const drawerStore = createBoolStore("proink.drawerOpen", true);
const annotationsStore = createBoolStore("proink.showAnnotations", true);
const sidebarWidthStore = createNumberStore("proink.sidebarWidth", 236, 128, 380);
const railWidthStore = createNumberStore("proink.railWidth", 172, 118, 260);
const chatWidthStore = createNumberStore("proink.chatWidth", 420, 300, 820);
const drawerWidthStore = createNumberStore("proink.drawerWidth", 320, 240, 520);

function subscribeFullscreenSupport() {
  return () => {};
}

function fullscreenSupported() {
  return typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.requestFullscreen === "function";
}

function commit(next: DesignDocument, key?: string) {
  setBooth(next, key ? { key } : undefined);
}

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

type Actions = { openPanel: (panel: ChatPanel) => void; newChat: () => void };

export default function Studio({
  userName,
  account,
  initialProviders,
  greetingSeed = 0,
}: {
  userName?: string;
  account?: StudioUserAccount;
  initialProviders?: Record<string, boolean>;
  greetingSeed?: number;
}) {
  // Initialize access store synchronously before ChatProvider mounts and triggers cloud loads.
  if (account) {
    initStudioAccess({
      userId: account.userId,
      email: account.email,
      realRole: account.realRole,
      previewingAsTeam: account.previewingAsTeam,
    });
  }
  const document = useSyncExternalStore(subscribeBooth, getBooth, getServerBooth);
  // The chat lives above the workspace, so the workspace hands its handlers up through this ref.
  const actions = useRef<Actions>({ openPanel: () => {}, newChat: () => {} });
  return (
    <ChatProvider
      onDocument={setBooth}
      onFocus={() => {}}
      onNewChat={() => actions.current.newChat()}
      onOpenPanel={(panel) => actions.current.openPanel(panel)}
      sceneEmpty={document.parts.length === 0 && document.walls.every((wall) => wall.bays.length === 0)}
      initialProviders={initialProviders}
    >
      <Workspace actionsRef={actions} userName={userName} account={account} greetingSeed={greetingSeed} />
    </ChatProvider>
  );
}

type SignalSnapshot = {
  threadId: string;
  ready: boolean;
  opening: boolean;
  workLoading: boolean;
  prodReady: boolean;
  messageCount: number;
  priceSig: string;
  modelSig: string;
  boardsSig: string;
  checksSig: string;
  simSig: string;
  generating: boolean;
};

function Workspace({
  actionsRef,
  userName,
  account,
  greetingSeed = 0,
}: {
  actionsRef: RefObject<Actions>;
  userName?: string;
  account?: StudioUserAccount;
  greetingSeed?: number;
}) {
  const chat = useChatStudio();
  const document = useSyncExternalStore(subscribeBooth, getBooth, getServerBooth);
  const rawSelection = useSyncExternalStore(subscribeSelection, getSelection, getServerSelection);
  const priceBook = useSyncExternalStore(subscribePriceBook, getPriceBook, getServerPriceBook);
  const costing = useSyncExternalStore(subscribeCosting, getCosting, getServerCosting);
  const loadState = useSyncExternalStore(subscribeJobLoadState, getJobLoadState, getServerJobLoadState);

  const sidebarOpen = useSyncExternalStore(sidebarStore.subscribe, sidebarStore.read, sidebarStore.server);
  const railOpen = useSyncExternalStore(railStore.subscribe, railStore.read, railStore.server);
  const drawerOpen = useSyncExternalStore(drawerStore.subscribe, drawerStore.read, drawerStore.server);
  const showAnnotations = useSyncExternalStore(annotationsStore.subscribe, annotationsStore.read, annotationsStore.server);
  const sidebarWidth = useSyncExternalStore(sidebarWidthStore.subscribe, sidebarWidthStore.read, sidebarWidthStore.server);
  const railWidth = useSyncExternalStore(railWidthStore.subscribe, railWidthStore.read, railWidthStore.server);
  const chatWidth = useSyncExternalStore(chatWidthStore.subscribe, chatWidthStore.read, chatWidthStore.server);
  const drawerWidth = useSyncExternalStore(drawerWidthStore.subscribe, drawerWidthStore.read, drawerWidthStore.server);
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const [resizingRail, setResizingRail] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab | null>(null);
  const [inputMode, setInputMode] = useState<"chat" | "manual">("chat");
  const [railPinned, setRailPinned] = useState(false);
  const [updatedTabs, setUpdatedTabs] = useState<ReadonlySet<WorkspaceTab>>(() => new Set());
  const [filesOpen, setFilesOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeModal, setActiveModal] = useState<StudioModalId | null>(null);
  const [sendQuoteModal, setSendQuoteModal] = useState<{ open: boolean; quotationId: string | null }>({ open: false, quotationId: null });
  const [landingTab, setLandingTab] = useState<WorkspaceTab | null>(null);

  const [drawerTool, setDrawerTool] = useState<DrawerTool>("edit");
  const splitBoxRef = useRef<HTMLDivElement>(null);
  const modelBoxRef = useRef<HTMLDivElement>(null);
  const viewportBox = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ChatComposerHandle | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const canFullscreen = useSyncExternalStore(subscribeFullscreenSupport, fullscreenSupported, () => false);

  const [view, setView] = useState<ViewMode>("perspective");
  const [mode, setMode] = useState<GizmoMode>("move");
  const [snap, setSnap] = useState<SnapSetting>(DEFAULT_SNAP);
  const [explode, setExplode] = useState(0);

  const job = useSyncExternalStore(subscribeJob, getJob, getServerJob);
  const client = job.client;
  const margin = job.margin;
  const setClient = (next: ChatClient) => setJob({ client: next, margin: clientMarginFor(next) });
  const setMargin = (next: number) => setJob({ margin: next });
  const activeThreadTitle = useMemo(
    () => chat.threads.find((thread) => thread.id === chat.activeId)?.title ?? "",
    [chat.threads, chat.activeId],
  );
  const manualConfig = useMemo(() => readManualConfig(costing.manual), [costing.manual]);
  const jobTitle = useMemo(
    () =>
      deriveQuoteTitle({
        explicitTitle: costing.quote.title,
        chatTitle: activeThreadTitle,
        clientName: client.name,
        manualItems: manualConfig?.items,
        document,
      }),
    [costing.quote.title, activeThreadTitle, client.name, manualConfig, document],
  );
  const [fileError, setFileError] = useState<string | null>(null);
  const [filePending, setFilePending] = useState<"quote" | "pdf" | "dxf" | null>(null);
  const [sheet, setSheet] = useState<DrawingSheet>("technical");

  const partIdSet = useMemo(() => new Set(document.parts.map((part) => part.id)), [document.parts]);
  const selection = useMemo(
    () => rawSelection.filter((id) => partIdSet.has(id) || id.startsWith("panel:")),
    [rawSelection, partIdSet],
  );
  useEffect(() => {
    if (selection.length !== rawSelection.length) setSelection(selection);
  }, [selection, rawSelection]);

  useEffect(() => {
    const root = window.document;
    function onFullscreenChange() {
      setFullscreen(root.fullscreenElement === viewportBox.current);
    }
    root.addEventListener("fullscreenchange", onFullscreenChange);
    return () => root.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  // Gracefully reclaim space when crossing below 1280px (13–14" laptops) without fighting manual toggles.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const narrowQuery = window.matchMedia("(max-width: 1279px)");
    const onNarrowChange = (event: MediaQueryListEvent) => {
      if (event.matches && sidebarStore.read()) {
        sidebarStore.write(false);
      }
    };
    narrowQuery.addEventListener("change", onNarrowChange);
    return () => {
      narrowQuery.removeEventListener("change", onNarrowChange);
    };
  }, []);

  const hasDesign = document.parts.length > 0 || document.walls.some((wall) => wall.bays.length > 0);
  const needsModel = !loadState.workLoading && (activeTab === "model" || activeTab === "drawings" || filesOpen);
  const model = useMemo(() => (needsModel ? compileDesign(document) : EMPTY_MODEL), [needsModel, document]);

  // Compute produceDesign (including 2D board cutting & polygon nesting) asynchronously so opening
  // a heavy conversation paints the chat immediately without freezing the main thread.
  const [computedProd, setComputedProd] = useState<{
    document: DesignDocument;
    priceBook: PriceBook;
    result: ProductionResult;
  } | null>(null);
  const needsProductionUrgently =
    activeTab === "price" || activeTab === "quote" || activeTab === "boards" || activeTab === "drawings" || activeTab === "checks";
  const prodIsCurrent =
    !loadState.workLoading &&
    (!hasDesign || (computedProd?.document === document && computedProd?.priceBook === priceBook));

  useEffect(() => {
    if (loadState.workLoading || !hasDesign) return;
    if (computedProd?.document === document && computedProd?.priceBook === priceBook) return;
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      const compiled = compileDesign(document);
      const result = produceDesign(document, seedCatalog(), priceBook, compiled);
      if (!cancelled) setComputedProd({ document, priceBook, result });
    };
    if (needsProductionUrgently) {
      // Yield one frame so the tab panel & loader paint immediately before running cutting/nesting.
      const timer = window.setTimeout(run, 0);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    const idleCallback = typeof window !== "undefined" ? (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }).requestIdleCallback : undefined;
    const cancelIdle = typeof window !== "undefined" ? (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback : undefined;
    if (idleCallback && cancelIdle) {
      const idleId = idleCallback(run, { timeout: 600 });
      return () => {
        cancelled = true;
        cancelIdle(idleId);
      };
    }
    const timer = globalThis.setTimeout(run, 250);
    return () => {
      cancelled = true;
      globalThis.clearTimeout(timer);
    };
  }, [loadState.workLoading, hasDesign, document, priceBook, needsProductionUrgently, computedProd]);

  const production = !hasDesign || !prodIsCurrent ? EMPTY_PRODUCTION : computedProd!.result;
  const blocked = hasBlockingIssues(production.issues);
  const blockedHint = "Fix the errors in Checks first. The production check blocks these files until a serious finding is fixed or accepted.";
  const errorCount = production.issues.filter((issue) => issue.severity === "error").length;
  const costed = useMemo(() => applyCosting(production.lines, costing), [production.lines, costing]);

  const hasSuggestedCosts = (costing.review?.suggestions.length ?? 0) > 0;
  const isPriced = costed.lines.length > 0 || hasSuggestedCosts || (loadState.workLoading && chat.activeHasPrice);

  const totalCents = useMemo(
    () => (prodIsCurrent ? quoteTotals(clientSections(document, costed.lines, margin, costing.quote, costing.sections), 0).sellCents : 0),
    [prodIsCurrent, document, costed.lines, margin, costing.quote, costing.sections],
  );
  const totalBoards = useMemo(
    () => production.cutting.groups.reduce((sum, group) => sum + group.boards.length, 0),
    [production.cutting.groups],
  );

  const liveSimulation = useMemo(() => readSimulation(chat.messages), [chat.messages]);
  const savedSimulation = useSyncExternalStore(subscribeSimulation, getSimulation, getServerSimulation);
  const simulation = { ...liveSimulation, image: liveSimulation.image ?? savedSimulation };
  const generating = simulation.pending;
  const hasSimulation = Boolean(simulation.image || chat.activeHasSimulation);

  // Lazily resolve the saved simulation signed URL only when the Simulation tab is opened.
  useEffect(() => {
    if (activeTab !== "simulation" || loadState.workLoading) return;
    if (!chat.activeSimulationPath || simulation.image || generating) return;
    void ensureSimulationLoaded(chat.activeSimulationPath);
  }, [activeTab, loadState.workLoading, chat.activeSimulationPath, simulation.image, generating]);

  // Lazily fetch only the exact missing 3D meshes & artwork images when 3D or Technical opens.
  useEffect(() => {
    if (loadState.workLoading || !hasDesign) return;
    if (activeTab !== "model" && activeTab !== "drawings") return;
    void loadDesignMeshes(document);
    void loadDesignAssets(document);
  }, [activeTab, loadState.workLoading, hasDesign, document]);

  // --- Smart tab landing, auto-follow from empty starter, and non-intrusive Updated dots ------
  const currentSignals: SignalSnapshot = {
    threadId: chat.activeId,
    ready: chat.ready,
    opening: chat.opening,
    workLoading: loadState.workLoading,
    prodReady: prodIsCurrent,
    messageCount: chat.messages.length,
    priceSig: `${costed.lines.length}:${totalCents}:${costing.sections.length}`,
    modelSig: `${document.parts.length}:${document.walls.reduce((sum, wall) => sum + wall.bays.length, 0)}:${document.assembled ? 1 : 0}`,
    boardsSig: `${totalBoards}:${production.cutting.groups.length}`,
    checksSig: `${errorCount}:${production.issues.length}:${document.review ? 1 : 0}`,
    simSig: `${simulation.image ? `${simulation.image.length}:${simulation.image.slice(0, 32)}` : ""}:${generating ? 1 : 0}`,
    generating,
  };

  const [prevSignals, setPrevSignals] = useState<SignalSnapshot>(currentSignals);
  const signalsChanged =
    prevSignals.threadId !== currentSignals.threadId ||
    prevSignals.ready !== currentSignals.ready ||
    prevSignals.opening !== currentSignals.opening ||
    prevSignals.workLoading !== currentSignals.workLoading ||
    prevSignals.prodReady !== currentSignals.prodReady ||
    prevSignals.messageCount !== currentSignals.messageCount ||
    prevSignals.priceSig !== currentSignals.priceSig ||
    prevSignals.modelSig !== currentSignals.modelSig ||
    prevSignals.boardsSig !== currentSignals.boardsSig ||
    prevSignals.checksSig !== currentSignals.checksSig ||
    prevSignals.simSig !== currentSignals.simSig ||
    prevSignals.generating !== currentSignals.generating;

  if (signalsChanged) {
    setPrevSignals(currentSignals);
    if (currentSignals.ready && !currentSignals.opening) {
      const threadSwitched = prevSignals.threadId !== currentSignals.threadId || !prevSignals.ready || prevSignals.opening;
      const hydratedAsync = prevSignals.workLoading || !prevSignals.prodReady || currentSignals.workLoading || !currentSignals.prodReady;
      if (threadSwitched) {
        // Switching jobs or loading fresh keeps Chat centered and calm; the workspace rail shows all outputs ready to open.
        const materializedFromDraft = prevSignals.threadId === DRAFT_CHAT_ID && currentSignals.threadId !== DRAFT_CHAT_ID;
        setUpdatedTabs(new Set());
        setFileError(null);
        if (materializedFromDraft && inputMode === "manual") {
          setActiveTab(landingTab ?? "price");
        } else {
          const isSavedManualJob = !currentSignals.workLoading && Boolean(costing.manual) && currentSignals.messageCount === 0;
          setInputMode(isSavedManualJob ? "manual" : "chat");
          setActiveTab(landingTab ?? (isSavedManualJob ? "price" : null));
        }
        if (landingTab) setLandingTab(null);
      } else if (prevSignals.workLoading && !currentSignals.workLoading && Boolean(costing.manual) && currentSignals.messageCount === 0) {
        setInputMode("manual");
        if (activeTab === null) setActiveTab("price");
      } else if (generating && !prevSignals.generating) {
        setActiveTab("simulation");
        setUpdatedTabs((current) => {
          if (!current.has("simulation")) return current;
          const next = new Set(current);
          next.delete("simulation");
          return next;
        });
      } else if (!hydratedAsync) {
        const newlyUpdated: WorkspaceTab[] = [];
        if (currentSignals.priceSig !== prevSignals.priceSig && isPriced) newlyUpdated.push("price");
        if (currentSignals.simSig !== prevSignals.simSig && (generating || simulation.image)) newlyUpdated.push("simulation");
        if (currentSignals.modelSig !== prevSignals.modelSig && hasDesign) newlyUpdated.push("model");
        if (currentSignals.boardsSig !== prevSignals.boardsSig && totalBoards > 0) newlyUpdated.push("boards");
        if (currentSignals.checksSig !== prevSignals.checksSig && (errorCount > 0 || document.review)) newlyUpdated.push("checks");
        const offScreen = newlyUpdated.filter((tab) => tab !== activeTab);
        if (offScreen.length > 0) {
          setUpdatedTabs((current) => {
            const next = new Set(current);
            offScreen.forEach((tab) => next.add(tab));
            return next;
          });
        }
      }
    }
  }

  const started =
    chat.messages.length > 0 ||
    activeTab !== null ||
    isPriced ||
    hasDesign ||
    hasSimulation ||
    generating ||
    (loadState.workLoading && (chat.activeHasPrice || chat.activeHasSimulation || chat.activePartCount > 0));
  const showWorkspaceRail = started || railPinned;

  function selectTab(tab: WorkspaceTab) {
    setFileError(null);
    setActiveTab(tab);
    setUpdatedTabs((current) => {
      if (!current.has(tab)) return current;
      const next = new Set(current);
      next.delete(tab);
      return next;
    });
  }

  function toggleTab(tab: WorkspaceTab) {
    if (activeTab === tab) {
      setActiveTab(null);
      return;
    }
    selectTab(tab);
  }

  function backToChat() {
    setActiveTab(null);
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  const selectedParts = useMemo(() => document.parts.filter((part) => selection.includes(part.id)), [document.parts, selection]);
  const selectedPartIds = useMemo(() => selectedParts.map((part) => part.id), [selectedParts]);
  const editableCount = selectedParts.filter((part) => !part.locked).length;
  const wholeGroup =
    selectedParts.length > 1 &&
    selectedParts[0].group !== undefined &&
    selectedParts.every((part) => part.group === selectedParts[0].group) &&
    document.parts.filter((part) => part.group === selectedParts[0].group).length === selectedParts.length;
  const selectedBay = selection.length === 1 && selection[0].startsWith("panel:") ? selection[0] : null;

  useEffect(() => {
    actionsRef.current = {
      openPanel: (panel) => {
        if (panel === "cost") selectTab("price");
        else if (panel === "simulation") selectTab("simulation");
        else if (panel === "checks") selectTab("checks");
        else {
          selectTab("model");
          showDrawer("edit");
        }
      },
      newChat: () => {
        setActiveTab(null);
        setInputMode("chat");
        setRailPinned(false);
        setUpdatedTabs(new Set());
        setFileError(null);
      },
    };
  });

  function switchInputMode(next: "chat" | "manual") {
    setInputMode(next);
    if (next === "manual" && activeTab === null && (Boolean(costing.manual) || isPriced)) {
      selectTab("price");
    }
  }

  function startNewManualQuote() {
    chat.newChat();
    setInputMode("manual");
  }

  function commitManualPricing(nextDocument: DesignDocument, nextCosting: Costing) {
    commit(nextDocument);
    setCosting(nextCosting);
  }

  function handleStartManualPricing(title: string) {
    setLandingTab("price");
    selectTab("price");
    if (!getActiveProjectId()) void chat.ensureJob({ title, skill: "pricing" });
  }

  function openQuote() {
    selectTab("quote");
  }

  function openDrawings() {
    setSheet("technical");
    selectTab("drawings");
  }

  function openCutting() {
    selectTab("boards");
  }

  function usedArtwork() {
    const used = new Set(document.parts.flatMap((part) => (part.images ?? []).map((image) => image.assetId)));
    return getAssets()
      .filter((asset) => used.has(asset.id))
      .map(({ id, name, dataUrl, width, height }) => ({ id, name, dataUrl, width, height }));
  }

  async function openProject(project: OpenedProject) {
    await restoreAssets(project.assets);
    await saveMeshes(project.meshes);
    setCosting(project.costing);
    commit(project.document);
    if (!getActiveProjectId()) await chat.ensureJob({ title: jobTitle || "Imported project" });
    setSelection(EMPTY_IDS);
    setFilesOpen(false);
    selectTab("model");
  }

  async function addModel(file: File) {
    const added = await addModelFile(document, file);
    commit(added.document);
    if (!getActiveProjectId()) await chat.ensureJob({ title: file.name.replace(/\.[^.]+$/, "") || "3D model" });
    setSelection(added.ids);
    selectTab("model");
    return added.note;
  }

  async function download(kind: "quote" | "pdf" | "dxf") {
    setFileError(null);
    if (blocked) {
      setFileError(blockedHint);
      return;
    }
    setFilePending(kind);
    try {
      if (kind === "quote") {
        if (!getActiveProjectId()) await chat.ensureJob({ title: jobTitle || "Quotation" });
        await issueQuote({ document, costing, marginPercent: margin, jobTitle, clientName: client.name, sourceKind: job.sourceKind });
        return;
      }
      const response = await fetch(kind === "pdf" ? "/api/files/technical" : "/api/files/dxf", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(kind === "pdf" ? { document, jobTitle, clientName: client.name, artwork: usedArtwork() } : { document }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? "The file could not be generated.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement("a");
      link.href = url;
      const named = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/);
      link.download = named?.[1] || (kind === "pdf" ? "proink-technical.pdf" : "proink-cnc-files.zip");
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "The file could not be generated.");
    } finally {
      setFilePending(null);
    }
  }

  // --- Editing in the 3D pane ----------------------------------------------------------------

  function showDrawer(tool: DrawerTool) {
    setDrawerTool(tool);
    drawerStore.write(true);
  }

  function chooseDrawer(id: DrawerTool) {
    if (drawerOpen && drawerTool === id) {
      drawerStore.write(false);
      return;
    }
    setDrawerTool(id);
    if (!drawerOpen) drawerStore.write(true);
  }

  function toggleFullscreen() {
    const box = viewportBox.current;
    if (!box || typeof box.requestFullscreen !== "function") return;
    if (window.document.fullscreenElement === box) void window.document.exitFullscreen();
    else void box.requestFullscreen();
  }

  function pick(id: string | null, modifiers: PickModifiers) {
    if (id === null) {
      setSelection(EMPTY_IDS);
      return;
    }
    const isPart = partIdSet.has(id);
    let ids = isPart && !modifiers.alt ? expandToGroups(document, [id]) : [id];
    if (isPart && !modifiers.alt && !modifiers.shift && ids.length > 1) {
      const whole = ids.length === selection.length && ids.every((item) => selection.includes(item));
      const group = document.parts.find((part) => part.id === id)?.group;
      const inside = selection.length === 1 && document.parts.find((part) => part.id === selection[0])?.group === group;
      if (whole || inside) ids = [id];
    }
    if (modifiers.shift) {
      const current = new Set(selection);
      const allIn = ids.every((item) => current.has(item));
      setSelection(allIn ? selection.filter((item) => !ids.includes(item)) : [...selection.filter((item) => item.startsWith("panel:") === id.startsWith("panel:")), ...ids]);
    } else {
      setSelection(ids);
    }
    if (isPart) showDrawer("edit");
    else if (id.startsWith("panel:")) showDrawer("booth");
  }

  function transform(ids: string[], change: Transform) {
    commit(applyTransform(document, ids, change));
  }

  function duplicateSelection() {
    if (selectedPartIds.length === 0) return;
    const copy = duplicateParts(document, selectedPartIds);
    commit(copy.document);
    setSelection(copy.ids);
  }

  function deleteSelection() {
    if (selectedPartIds.length === 0) return;
    const removable = new Set(editableIds(document, selectedPartIds));
    if (removable.size === 0) return;
    commit(removeParts(document, selectedPartIds));
    setSelection(selectedPartIds.filter((id) => !removable.has(id)));
  }

  function groupSelection() {
    if (selectedPartIds.length < 2 || wholeGroup) return;
    commit(groupParts(document, selectedPartIds, "Group").document);
  }

  function ungroupSelection() {
    if (!selectedParts.some((part) => part.group)) return;
    commit(ungroupParts(document, selectedPartIds));
  }

  function applyTemplateResult(result: TemplateResult, template: Template) {
    commit(result.document);
    if (!getActiveProjectId()) void chat.ensureJob({ title: template.name });
    setSelection(result.ids);
    selectTab("model");
    showDrawer(template.kind === "scene" ? "booth" : "edit");
  }

  // Global layout shortcuts (Cmd/Ctrl+K search, Cmd/Ctrl+B sidebar, Cmd/Ctrl+J or Cmd/Ctrl+L return to chat, Esc closes modal)
  useEffect(() => {
    function onGlobalKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && searchOpen) {
        event.preventDefault();
        setSearchOpen(false);
        return;
      }
      if (event.key === "Escape" && filesOpen) {
        event.preventDefault();
        setFilesOpen(false);
        return;
      }
      const command = event.metaKey || event.ctrlKey;
      if (!command || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        setActiveModal(null);
        setSearchOpen((open) => !open);
      } else if (key === "b") {
        event.preventDefault();
        sidebarStore.write(!sidebarStore.read());
      } else if (key === "j" || key === "l") {
        event.preventDefault();
        setActiveTab(null);
        requestAnimationFrame(() => composerRef.current?.focus());
      }
    }
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [filesOpen, searchOpen]);

  // 3D Editor shortcuts
  useEffect(() => {
    if (activeTab !== "model" || filesOpen || searchOpen || activeModal !== null) return;
    function onKeyDown(event: KeyboardEvent) {
      if (isTyping(event.target)) return;
      if (explode > 0) return;
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (command && key === "z") {
        event.preventDefault();
        if (event.shiftKey) redoBooth();
        else undoBooth();
        return;
      }
      if (command && key === "y") {
        event.preventDefault();
        redoBooth();
        return;
      }
      if (command && key === "d") {
        event.preventDefault();
        duplicateSelection();
        return;
      }
      if (command && key === "g") {
        event.preventDefault();
        if (event.shiftKey) ungroupSelection();
        else groupSelection();
        return;
      }
      if (command && key === "a") {
        event.preventDefault();
        setSelection(document.parts.filter((part) => !part.hidden).map((part) => part.id));
        return;
      }
      if (command) return;

      if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedPartIds.length === 0) return;
        event.preventDefault();
        deleteSelection();
      } else if (event.key === "Escape") {
        setSelection(EMPTY_IDS);
      } else if (key === "w") {
        setMode("move");
      } else if (key === "e") {
        setMode("rotate");
      } else if (key === "r" && selectedParts.length === 1) {
        setMode("scale");
      } else if (key === "d" && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        annotationsStore.write(!annotationsStore.read());
      } else if (event.key.startsWith("Arrow") && editableCount > 0) {
        event.preventDefault();
        const step = event.shiftKey ? 100 : snap.grid > 0 ? snap.grid : 10;
        const delta = { x: 0, y: 0, z: 0 };
        if (event.altKey) {
          if (event.key === "ArrowUp") delta.y = step;
          if (event.key === "ArrowDown") delta.y = -step;
        } else {
          if (event.key === "ArrowLeft") delta.x = -step;
          if (event.key === "ArrowRight") delta.x = step;
          if (event.key === "ArrowUp") delta.z = -step;
          if (event.key === "ArrowDown") delta.z = step;
        }
        commit(moveParts(document, selectedPartIds, delta), "nudge");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function downloadSimulation() {
    if (!simulation.image) return;
    const link = window.document.createElement("a");
    link.href = simulation.image;
    link.download = "proink-simulation.png";
    link.click();
  }

  const canReadPrices = account?.canReadPrices ?? false;
  const canManageTeam = account?.canManageTeam ?? false;
  const canPreviewAsTeam = account?.canPreviewAsTeam ?? false;
  const previewingAsTeam = account?.previewingAsTeam ?? false;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg text-ink">
      {previewingAsTeam ? <PreviewRoleBanner /> : null}
      <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* Far Left: collapsible & width-resizable Jobs & Settings sidebar (drag narrow to collapse) */}
      <aside
        style={{ width: sidebarOpen ? sidebarWidth : 56 }}
        className={`flex shrink-0 flex-col overflow-hidden border-r border-sidebar-line bg-sidebar ${
          resizingSidebar ? "" : "transition-[width] duration-200 ease-out"
        }`}
      >
        <div
          className={
            sidebarOpen
              ? "shrink-0 px-2.5 pt-2.5 pb-2"
              : "flex shrink-0 flex-col items-center gap-1 px-2 pt-2.5 pb-2"
          }
        >
          <button
            type="button"
            onClick={() => chat.newChat()}
            title="New chat"
            aria-label="New chat"
            className={`group flex items-center rounded-xl border border-sidebar-line bg-panel text-[13px] font-semibold text-ink shadow-[0_1px_2px_rgb(12_39_133/0.04)] transition-colors hover:border-line-strong hover:bg-raised/60 ${
              sidebarOpen ? "h-9 w-full gap-2.5 px-2 text-left" : "h-9 w-9 justify-center"
            }`}
          >
            <span
              aria-hidden="true"
              className="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent shadow-[0_1px_2px_rgb(12_39_133/0.18)] transition-transform group-hover:scale-105"
            >
              <Plus size={13} strokeWidth={2.75} />
            </span>
            {sidebarOpen ? <span className="truncate">New chat</span> : null}
          </button>

          <nav
            aria-label="Studio navigation"
            className={sidebarOpen ? "mt-1 space-y-0.5" : "flex flex-col items-center gap-1"}
          >
            <SideItem icon={Calculator} label="Manual price" open={sidebarOpen} onClick={startNewManualQuote} />
            <SideItem icon={Search} label="Search" open={sidebarOpen} onClick={() => setSearchOpen(true)} />
            <SideItem icon={BookOpen} label={canReadPrices ? "Price book" : "Materials"} open={sidebarOpen} onClick={() => setActiveModal("materials")} />
            <SideItem icon={Users} label="Clients" open={sidebarOpen} onClick={() => setActiveModal("clients")} />
          </nav>
        </div>

        {sidebarOpen ? <div className="mx-3 shrink-0 border-t border-sidebar-line/70" aria-hidden="true" /> : null}

        {sidebarOpen ? <ChatList /> : <div className="flex-1" />}

        <div
          className={`flex shrink-0 items-center border-t border-sidebar-line p-2 ${
            sidebarOpen ? "justify-between gap-1.5" : "flex-col justify-center gap-1.5"
          }`}
        >
          <ProfileMenu
            open={sidebarOpen}
            displayName={account?.displayName || userName}
            email={account?.email}
            canReadPrices={canReadPrices}
            canManageTeam={canManageTeam}
            canPreviewAsTeam={canPreviewAsTeam}
            previewingAsTeam={previewingAsTeam}
            onOpenModal={setActiveModal}
          />
          <button
            type="button"
            onClick={() => sidebarStore.write(!sidebarOpen)}
            aria-label={sidebarOpen ? "Collapse sidebar (⌘B)" : "Expand sidebar (⌘B)"}
            title={sidebarOpen ? "Collapse sidebar (⌘B)" : "Expand sidebar (⌘B)"}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sidebar-line bg-panel text-muted shadow-[0_1px_2px_rgb(12_39_133/0.04)] transition-colors hover:border-line-strong hover:bg-raised/60 hover:text-ink"
          >
            {sidebarOpen ? <PanelLeftClose size={15} strokeWidth={2} aria-hidden="true" /> : <PanelLeftOpen size={15} strokeWidth={2} aria-hidden="true" />}
          </button>
        </div>
      </aside>

      <ResizeHandle
        label="Resize left menu"
        value={sidebarWidth}
        min={sidebarWidthStore.min}
        max={sidebarWidthStore.max}
        defaultValue={sidebarWidthStore.fallback}
        collapsed={!sidebarOpen}
        collapsedWidth={56}
        collapseThreshold={104}
        onCollapsedChange={(next) => sidebarStore.write(!next)}
        onChange={sidebarWidthStore.write}
        onDraggingChange={setResizingSidebar}
      />

      {/* Main area: minimal borderless top bar + Left Chat (stays in view when split) + Right Workspace screen + Right vertical rail */}
      <main className="flex min-w-0 flex-1 flex-col bg-bg">
        {/* Single minimal borderless top bar */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 bg-bg px-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <div
              role="group"
              aria-label="Pricing mode"
              className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5 shadow-soft"
            >
              <button
                type="button"
                aria-pressed={inputMode === "chat"}
                onClick={() => switchInputMode("chat")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  inputMode === "chat"
                    ? "bg-accent-soft text-accent"
                    : "text-muted hover:bg-raised hover:text-ink"
                }`}
              >
                <MessageSquare size={12.5} strokeWidth={2} aria-hidden="true" />
                Chat
              </button>
              <button
                type="button"
                aria-pressed={inputMode === "manual"}
                onClick={() => switchInputMode("manual")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  inputMode === "manual"
                    ? "bg-accent-soft text-accent"
                    : "text-muted hover:bg-raised hover:text-ink"
                }`}
              >
                <Calculator size={12.5} strokeWidth={2} aria-hidden="true" />
                Manual
              </button>
            </div>
            {activeTab !== null || inputMode === "manual" ? <ClientPicker value={client} onChange={setClient} /> : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {activeTab !== null ? (
              <button
                type="button"
                onClick={backToChat}
                aria-label={`Close ${TAB_LABEL[activeTab]}`}
                title={`Close ${TAB_LABEL[activeTab]} (⌘J)`}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-panel text-muted transition-colors hover:border-line-strong hover:bg-raised hover:text-ink"
              >
                <X size={15} strokeWidth={2.1} aria-hidden="true" />
              </button>
            ) : null}

            {!started ? (
              <button
                type="button"
                onClick={() => setRailPinned((open) => !open)}
                aria-pressed={showWorkspaceRail}
                aria-label={showWorkspaceRail ? "Hide workspace menu" : "Show workspace menu"}
                title={showWorkspaceRail ? "Hide workspace menu" : "Show workspace menu"}
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                  showWorkspaceRail
                    ? "border-accent-line bg-accent-soft text-accent"
                    : "border-line bg-panel text-muted hover:border-line-strong hover:bg-raised hover:text-ink"
                }`}
              >
                <LayoutGrid size={15} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </header>

        {fileError ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-danger/25 bg-danger-soft px-4 py-2 text-xs text-danger">
            <span className="flex items-center gap-2">
              <TriangleAlert size={14} className="shrink-0" aria-hidden="true" />
              {fileError}
            </span>
            <button type="button" onClick={() => setFileError(null)} aria-label="Dismiss" className="rounded p-0.5 hover:bg-danger/10">
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {/* Body: Always-visible Left Chat (full-width when alone, left resizable split pane when a screen is open) + Right Workspace Menu Rail */}
        <div className="flex min-h-0 flex-1">
          <div ref={splitBoxRef} className="flex min-h-0 min-w-0 flex-1">
            {/* Left / Full Chat (or Manual Pricing) pane — Chat stays mounted so scroll, draft, and greeting never reset */}
            <div
              style={activeTab !== null ? { width: `min(${chatWidth}px, calc(100% - 340px))` } : undefined}
              className={activeTab !== null ? "flex min-h-0 shrink-0 flex-col border-r border-line bg-bg" : "flex min-h-0 min-w-0 flex-1 flex-col bg-bg"}
            >
              <div className={inputMode === "chat" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                <ChatConversation userName={userName} greetingSeed={greetingSeed} composerRef={composerRef} docked={activeTab !== null} />
              </div>
              {inputMode === "manual" ? (
                <ManualPricingPanel
                  document={document}
                  costing={costing}
                  priceBook={priceBook}
                  onCommit={commitManualPricing}
                  onStartPricing={handleStartManualPricing}
                  onOpenQuote={openQuote}
                />
              ) : null}
            </div>

            {activeTab !== null ? (
              <>
                <ResizeHandle
                  label="Resize chat and workspace screen"
                  value={chatWidth}
                  min={chatWidthStore.min}
                  max={chatWidthStore.max}
                  getMax={() => {
                    const total = splitBoxRef.current?.clientWidth ?? 0;
                    return total > 0 ? Math.max(chatWidthStore.min, Math.min(chatWidthStore.max, total - 340)) : chatWidthStore.max;
                  }}
                  defaultValue={chatWidthStore.fallback}
                  onChange={chatWidthStore.write}
                />

                {/* Right: Active Workspace screen (Price, Quotation, Simulation, 3D & Edit, Board Sheets, Technical, Checks) */}
                <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg">
                  {activeTab === "price" ? (
                    loadState.workLoading || !prodIsCurrent ? (
                      <WorkspaceLoading label="Loading pricing…" />
                    ) : (
                      <div className="animate-rise min-h-0 flex-1 overflow-auto bg-bg">
                        <CostPanel
                          document={document}
                          costed={costed}
                          costing={costing}
                          priceBook={priceBook}
                          marginPercent={margin}
                          onMargin={setMargin}
                          jobTitle={jobTitle}
                          onPreview={openQuote}
                          onDownload={() => void download("quote")}
                          onSend={
                            canReadPrices
                              ? (quotationId) => setSendQuoteModal({ open: true, quotationId: quotationId ?? null })
                              : undefined
                          }
                          downloading={filePending === "quote"}
                        />
                      </div>
                    )
                  ) : null}

                  {activeTab === "quote" ? (
                    loadState.workLoading || !prodIsCurrent ? (
                      <WorkspaceLoading label="Loading quotation…" />
                    ) : (
                      <QuotePreview
                        title={jobTitle}
                        clientName={client.name}
                        document={document}
                        sections={costing.sections}
                        lines={costed.lines}
                        quote={costing.quote}
                        marginPercent={margin}
                        pending={filePending === "quote"}
                        blocked={blocked}
                        blockedHint={blockedHint}
                        onDownload={() => void download("quote")}
                        onSend={
                          canReadPrices
                            ? () => setSendQuoteModal({ open: true, quotationId: null })
                            : undefined
                        }
                        onOpenPrice={() => selectTab("price")}
                        onOpenChecks={() => selectTab("checks")}
                      />
                    )
                  ) : null}

                  {activeTab === "simulation" ? (
                    <SimulationPreview
                      image={simulation.image}
                      pending={generating}
                      loading={loadState.workLoading || loadState.simulationLoading || (Boolean(chat.activeSimulationPath) && !simulation.image && !generating)}
                      error={simulation.error}
                      onDownload={downloadSimulation}
                      onStartSimulation={() => {
                        requestAnimationFrame(() => composerRef.current?.startSimulation());
                      }}
                      onEdit={chat.providerReady && chat.imageReady ? chat.requestSimulationEdit : undefined}
                      notice={chat.imageKeyMissing ? `Add ${providerById("google")?.env ?? "GOOGLE_GENERATIVE_AI_API_KEY"} to .env.local and restart to generate or edit a simulation.` : undefined}
                    />
                  ) : null}

                  {activeTab === "boards" ? (
                    loadState.workLoading || !prodIsCurrent ? (
                      <WorkspaceLoading label="Calculating board sheets…" />
                    ) : (
                      <CuttingPreview
                        plan={production.cutting}
                        blocked={blocked}
                        blockedHint={blockedHint}
                        onOpenChecks={() => selectTab("checks")}
                        onOpenModel={() => selectTab("model")}
                      />
                    )
                  ) : null}

                  {activeTab === "drawings" ? (
                    loadState.workLoading || !prodIsCurrent ? (
                      <WorkspaceLoading label="Preparing technical drawings…" />
                    ) : (
                      <DrawingsPreview
                        document={document}
                        model={model}
                        production={production}
                        sheet={sheet}
                        onSheet={setSheet}
                        pending={filePending === "pdf" || filePending === "dxf" ? filePending : null}
                        blocked={blocked}
                        blockedHint={blockedHint}
                        onDownload={() => void download("pdf")}
                        onDownloadDxf={() => void download("dxf")}
                        onOpenCutting={openCutting}
                        onOpenModel={() => selectTab("model")}
                        onOpenChecks={() => selectTab("checks")}
                      />
                    )
                  ) : null}

                  {activeTab === "checks" ? (
                    loadState.workLoading || !prodIsCurrent ? (
                      <WorkspaceLoading label="Running checks…" />
                    ) : (
                      <div className="animate-rise min-h-0 flex-1 overflow-auto bg-bg">
                        <div className="mx-auto max-w-3xl py-6">
                          <CheckPanel
                            issues={production.issues}
                            document={document}
                            brief={jobBrief(chat.messages)}
                            sourceKind={job.sourceKind}
                            modelReady={chat.providerReady}
                            onDocument={commit}
                            onSelect={(ids) => {
                              setSelection(ids);
                              if (ids.length > 0) selectTab("model");
                            }}
                          />
                        </div>
                      </div>
                    )
                  ) : null}

                  {activeTab === "model" ? (
                    loadState.workLoading ? (
                      <WorkspaceLoading label="Loading 3D model…" />
                    ) : (
                    <div ref={modelBoxRef} className="flex min-h-0 flex-1">
                      {/* Left: Full-height 3D Viewport */}
                      <div
                        ref={viewportBox}
                        className="relative min-w-0 flex-1 bg-raised [&:fullscreen]:h-screen [&:fullscreen]:w-screen"
                      >
                        <Viewport
                          document={document}
                          model={model}
                          view={view}
                          selection={selection}
                          mode={mode}
                          snap={snap}
                          explode={explode}
                          showAnnotations={showAnnotations}
                          onPick={pick}
                          onTransform={transform}
                        />

                        {loadState.meshesLoading ? (
                          <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex items-center gap-2 rounded-lg border border-line bg-panel/92 px-2.5 py-1.5 text-[11px] font-medium text-muted shadow-soft backdrop-blur-md">
                            <BrandMark size={13} spinning />
                            Loading 3D meshes…
                          </div>
                        ) : null}

                        <div className="absolute top-3 left-3 z-20 flex gap-0.5 rounded-lg border border-line bg-panel/90 p-0.5 shadow-soft backdrop-blur-md">
                          {(["perspective", "plan", "front", "render"] as const).map((item) => {
                            const Icon = VIEW_ICON[item];
                            const active = view === item;
                            return (
                              <button
                                key={item}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setView(item)}
                                className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${active ? "bg-accent text-on-accent" : "text-muted hover:bg-raised hover:text-ink"}`}
                              >
                                <Icon size={12} strokeWidth={2} aria-hidden="true" />
                                {VIEW_LABEL[item]}
                              </button>
                            );
                          })}
                        </div>

                        {chat.assembling ? (
                          <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-panel/95 px-3 py-2 shadow-float backdrop-blur-md">
                            <p className="flex items-center gap-2 text-[11px] text-muted">
                              <BrandMark size={15} spinning />
                              Assembling {document.parts.length} pieces…
                            </p>
                            <button type="button" onClick={chat.stop} className="rounded-lg border border-line px-2.5 py-1.5 text-[11px] font-medium text-muted hover:bg-raised hover:text-ink">
                              Stop
                            </button>
                          </div>
                        ) : document.parts.length > 0 && !document.assembled ? (
                          <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-panel/95 px-3 py-2 shadow-float backdrop-blur-md">
                            <p className="text-[11px] text-muted">{document.parts.length} pieces priced, not assembled</p>
                            <button
                              type="button"
                              disabled={chat.busy || !chat.providerReady}
                              onClick={() => void chat.assembleStand()}
                              className="rounded-lg bg-accent px-2.5 py-1.5 text-[11px] font-medium text-on-accent disabled:opacity-40"
                            >
                              Assemble stand
                            </button>
                          </div>
                        ) : null}

                        <div className="absolute top-3 right-3 z-20 flex flex-col items-end gap-1.5">
                          <BlenderLink document={document} onDocument={commit} />
                          <div className="flex gap-0.5 rounded-lg border border-line bg-panel/90 p-0.5 shadow-soft backdrop-blur-md">
                            <button
                              type="button"
                              disabled={document.parts.length === 0}
                              onClick={() => {
                                if (window.confirm("Clear the canvas? This removes every piece from the model.")) {
                                  commit(createEmptyDesign());
                                  setSelection(EMPTY_IDS);
                                }
                              }}
                              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted"
                            >
                              <Eraser size={12} strokeWidth={2} aria-hidden="true" />
                              Clear
                            </button>
                            <button
                              type="button"
                              aria-pressed={showAnnotations}
                              aria-label={showAnnotations ? "Hide size and space annotations" : "Show size and space annotations"}
                              title={showAnnotations ? "Hide size & space annotations (D)" : "Show size & space annotations (D)"}
                              onClick={() => annotationsStore.write(!showAnnotations)}
                              className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${showAnnotations ? "bg-accent text-on-accent" : "text-muted hover:bg-raised hover:text-ink"}`}
                            >
                              <Ruler size={12} strokeWidth={2} aria-hidden="true" />
                              Dimensions
                            </button>
                            <button
                              type="button"
                              aria-pressed={explode > 0}
                              onClick={() => setExplode(explode > 0 ? 0 : 0.7)}
                              className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${explode > 0 ? "bg-accent text-on-accent" : "text-muted hover:bg-raised hover:text-ink"}`}
                            >
                              <Boxes size={12} strokeWidth={2} aria-hidden="true" />
                              {explode > 0 ? "Assemble" : "Explode"}
                            </button>
                            {canFullscreen ? (
                              <button
                                type="button"
                                aria-pressed={fullscreen}
                                onClick={toggleFullscreen}
                                className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${fullscreen ? "bg-accent text-on-accent" : "text-muted hover:bg-raised hover:text-ink"}`}
                              >
                                {fullscreen ? <Minimize2 size={12} strokeWidth={2} aria-hidden="true" /> : <Maximize2 size={12} strokeWidth={2} aria-hidden="true" />}
                                <span className="hidden xl:inline">{fullscreen ? "Exit" : "Full screen"}</span>
                              </button>
                            ) : null}
                            <button
                              type="button"
                              aria-pressed={drawerOpen}
                              aria-label={drawerOpen ? "Hide inspector" : "Show inspector"}
                              title={drawerOpen ? "Hide inspector" : "Show inspector"}
                              onClick={() => drawerStore.write(!drawerOpen)}
                              className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${drawerOpen ? "bg-accent-soft text-accent" : "text-muted hover:bg-raised hover:text-ink"}`}
                            >
                              {drawerOpen ? <PanelRightClose size={12} strokeWidth={2} aria-hidden="true" /> : <PanelRightOpen size={12} strokeWidth={2} aria-hidden="true" />}
                              <span className="hidden xl:inline">Inspector</span>
                            </button>
                          </div>
                        </div>

                        {view !== "render" ? (
                          <EditorToolbar
                            mode={mode}
                            onMode={setMode}
                            snap={snap}
                            onSnap={setSnap}
                            parts={selectedParts}
                            groupName={wholeGroup && selectedParts[0].group ? (document.groups?.[selectedParts[0].group] ?? "Group") : null}
                            disabled={selectedParts.length > 0 && editableCount === 0}
                            onChange={(changes, key) => commit(updateParts(document, selectedPartIds, changes), key)}
                            onRename={(name) => {
                              const group = wholeGroup ? selectedParts[0].group : undefined;
                              commit(group ? renameGroup(document, group, name) : updateParts(document, selectedPartIds, { name }));
                            }}
                            canResize={selectedParts.length === 1}
                            canGroup={selectedPartIds.length > 1 && !wholeGroup}
                            canUngroup={selectedParts.some((part) => part.group)}
                            onDuplicate={duplicateSelection}
                            onDelete={deleteSelection}
                            onGroup={groupSelection}
                            onUngroup={ungroupSelection}
                          />
                        ) : null}
                      </div>

                      {/* Right: Resizable side-by-side collapsible CAD Inspector (Elements / Templates / Frame) */}
                      {drawerOpen ? (
                        <>
                          <ResizeHandle
                            label="Resize inspector panel"
                            invert
                            value={drawerWidth}
                            min={drawerWidthStore.min}
                            max={drawerWidthStore.max}
                            getMax={() => {
                              const total = modelBoxRef.current?.clientWidth ?? 0;
                              return total > 0 ? Math.max(drawerWidthStore.min, Math.min(drawerWidthStore.max, Math.floor(total * 0.6))) : drawerWidthStore.max;
                            }}
                            defaultValue={drawerWidthStore.fallback}
                            onChange={drawerWidthStore.write}
                          />
                          <aside
                            style={{ width: `min(${drawerWidth}px, 55%)` }}
                            className="flex shrink-0 flex-col border-l border-line bg-panel"
                          >
                            <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2.5">
                              {DRAWER_TABS.map(({ id, label, Icon }) => (
                                <button
                                  key={id}
                                  type="button"
                                  onClick={() => chooseDrawer(id)}
                                  className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors ${drawerTool === id ? "bg-accent-soft text-accent" : "text-muted hover:bg-raised hover:text-ink"}`}
                                >
                                  <Icon size={12} strokeWidth={2} aria-hidden="true" />
                                  {label}
                                </button>
                              ))}
                              <button
                                type="button"
                                aria-label="Hide inspector"
                                title="Hide inspector"
                                onClick={() => drawerStore.write(false)}
                                className="ml-auto flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
                              >
                                <X size={13} strokeWidth={2} aria-hidden="true" />
                              </button>
                            </div>
                            <div className="flex min-h-0 flex-1 flex-col overflow-auto">
                              {drawerTool === "edit" ? (
                                <EditPanel document={document} selection={selection} onDocument={commit} onSelect={setSelection} onOpenTemplates={() => showDrawer("templates")} />
                              ) : null}
                              {drawerTool === "templates" ? <TemplatesPanel document={document} onApply={applyTemplateResult} /> : null}
                              {drawerTool === "booth" ? (
                                <div>
                                  {selectedBay ? <SelectedBay document={document} selected={selectedBay} onDocument={commit} /> : null}
                                  <BoothMenu document={document} selected={selectedBay} onDocument={commit} onSelect={(id) => setSelection(id ? [id] : EMPTY_IDS)} />
                                </div>
                              ) : null}
                            </div>
                          </aside>
                        </>
                      ) : null}
                    </div>
                    )
                  ) : null}
                </div>
              </>
            ) : null}
          </div>

          {/* Right: Resizable & drag-to-collapse vertical Workspace menu */}
          {showWorkspaceRail ? (
            <>
              <ResizeHandle
                label="Resize workspace menu"
                invert
                value={railWidth}
                min={railWidthStore.min}
                max={railWidthStore.max}
                defaultValue={railWidthStore.fallback}
                collapsed={!railOpen}
                collapsedWidth={48}
                collapseThreshold={96}
                onCollapsedChange={(next) => railStore.write(!next)}
                onChange={railWidthStore.write}
                onDraggingChange={setResizingRail}
              />
              <nav
                aria-label="Workspace views"
                style={{ width: railOpen ? railWidth : 48 }}
                className={`animate-slide-in flex shrink-0 flex-col overflow-hidden border-l border-line bg-panel py-2.5 ${
                  resizingRail ? "" : "transition-[width] duration-200 ease-out"
                }`}
              >
                <div className={`flex flex-1 flex-col gap-4 overflow-y-auto ${railOpen ? "px-2" : "px-1.5"}`}>
                  <div className="space-y-0.5">
                    <RailTabButton
                      icon={MessageSquare}
                      label="Chat"
                      title={activeTab !== null ? "Expand chat to full width (⌘J)" : "Chat"}
                      active={activeTab === null}
                      compact={!railOpen}
                      onClick={backToChat}
                    />
                  </div>

                  <div className="space-y-0.5">
                    {railOpen ? (
                      <p className="flex items-center gap-1.5 px-2 pb-1 text-[10px] font-semibold tracking-wider text-subtle uppercase">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-blue" aria-hidden="true" />
                        <span className="truncate">Client quote</span>
                      </p>
                    ) : (
                      <div className="mx-1.5 my-1 h-px bg-line" aria-hidden="true" />
                    )}
                    <RailTabButton
                      icon={Receipt}
                      brandSpin={(loadState.workLoading || !prodIsCurrent) && (chat.activeHasPrice || isPriced)}
                      label="Price"
                      badge={!loadState.workLoading && prodIsCurrent && isPriced ? String(costed.lines.length) : undefined}
                      active={activeTab === "price"}
                      updated={updatedTabs.has("price")}
                      compact={!railOpen}
                      onClick={() => toggleTab("price")}
                    />
                    <RailTabButton
                      icon={FileText}
                      brandSpin={filePending === "quote"}
                      label="Quotation"
                      tone={blocked ? "danger" : undefined}
                      badge={blocked ? "!" : undefined}
                      title={blocked ? blockedHint : undefined}
                      active={activeTab === "quote"}
                      updated={updatedTabs.has("quote")}
                      compact={!railOpen}
                      onClick={() => (activeTab === "quote" ? backToChat() : openQuote())}
                    />
                    <RailTabButton
                      icon={Aperture}
                      brandSpin={generating || loadState.simulationLoading || (loadState.workLoading && chat.activeHasSimulation)}
                      label="Simulation"
                      badge={generating ? "…" : hasSimulation ? "Ready" : undefined}
                      active={activeTab === "simulation"}
                      updated={updatedTabs.has("simulation")}
                      compact={!railOpen}
                      onClick={() => toggleTab("simulation")}
                    />
                  </div>

                  <div className="space-y-0.5">
                    {railOpen ? (
                      <p className="flex items-center gap-1.5 px-2 pb-1 text-[10px] font-semibold tracking-wider text-subtle uppercase">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-yellow" aria-hidden="true" />
                        <span className="truncate">Workshop</span>
                      </p>
                    ) : (
                      <div className="mx-1.5 my-1 h-px bg-line" aria-hidden="true" />
                    )}
                    <RailTabButton
                      icon={Box}
                      brandSpin={(loadState.workLoading && chat.activePartCount > 0) || loadState.meshesLoading}
                      label="3D & Edit"
                      badge={
                        document.parts.length > 0
                          ? String(document.parts.length)
                          : loadState.workLoading && chat.activePartCount > 0
                            ? String(chat.activePartCount)
                            : undefined
                      }
                      active={activeTab === "model"}
                      updated={updatedTabs.has("model")}
                      compact={!railOpen}
                      onClick={() => toggleTab("model")}
                    />
                    <RailTabButton
                      icon={Scissors}
                      label="Board Sheets"
                      badge={blocked ? "!" : totalBoards > 0 ? String(totalBoards) : undefined}
                      tone={blocked ? "danger" : undefined}
                      title={blocked ? blockedHint : undefined}
                      active={activeTab === "boards"}
                      updated={updatedTabs.has("boards")}
                      compact={!railOpen}
                      onClick={() => (activeTab === "boards" ? backToChat() : openCutting())}
                    />
                    <RailTabButton
                      icon={Ruler}
                      label="Technical"
                      badge={blocked ? "!" : undefined}
                      tone={blocked ? "danger" : undefined}
                      title={blocked ? blockedHint : "Technical sheets"}
                      active={activeTab === "drawings"}
                      updated={updatedTabs.has("drawings")}
                      compact={!railOpen}
                      onClick={() => (activeTab === "drawings" ? backToChat() : openDrawings())}
                    />
                    <RailTabButton
                      icon={ListChecks}
                      label="Checks"
                      badge={errorCount > 0 ? String(errorCount) : undefined}
                      tone={errorCount > 0 ? "danger" : undefined}
                      active={activeTab === "checks"}
                      updated={updatedTabs.has("checks")}
                      compact={!railOpen}
                      onClick={() => toggleTab("checks")}
                    />
                  </div>
                </div>

                <div className={`mt-2 border-t border-line pt-2 ${railOpen ? "px-2" : "px-1.5"}`}>
                  <RailTabButton
                    icon={FolderOpen}
                    label="Files"
                    title="Save stand (.zip), open a saved project, or import 3D file"
                    active={filesOpen}
                    compact={!railOpen}
                    onClick={() => setFilesOpen(true)}
                  />
                </div>
              </nav>
            </>
          ) : null}
        </div>
      </main>

      {/* Files modal dialog (Save .zip, open saved project, import 3D file) */}
      {filesOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="files-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          onClick={(event) => {
            if (event.target === event.currentTarget) setFilesOpen(false);
          }}
        >
          <div className="animate-pop w-full max-w-md overflow-hidden rounded-2xl border border-line bg-panel shadow-pop">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <div>
                <h2 id="files-modal-title" className="text-sm font-semibold tracking-tight text-ink">Project files</h2>
                <p className="mt-0.5 text-[11px] text-muted">Save the stand, open a saved one, or import a 3D model</p>
              </div>
              <button
                type="button"
                onClick={() => setFilesOpen(false)}
                aria-label="Close files dialog"
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
              >
                <X size={15} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
            <div className="px-4 pb-5">
              <ProjectFiles document={document} model={model} costing={costing} jobTitle={jobTitle} onOpenProject={openProject} onAddModel={addModel} />
            </div>
          </div>
        </div>
      ) : null}
      {searchOpen ? (
        <SearchDialog
          recentThreads={chat.threads}
          activeChatId={chat.activeId}
          onClose={() => setSearchOpen(false)}
          onOpenChat={(chatId) => {
            setLandingTab(null);
            chat.openThread(chatId);
          }}
          onOpenQuotation={(chatId) => {
            if (chatId === chat.activeId) {
              openQuote();
            } else {
              setLandingTab("quote");
              chat.openThread(chatId);
            }
          }}
          onNewChat={(initialClient) => chat.newChat(initialClient)}
          onOpenModal={setActiveModal}
        />
      ) : null}
      {activeModal ? (
        <StudioModal
          modal={activeModal}
          account={account}
          onOpenQuotation={(chatId) => {
            if (chatId === chat.activeId) {
              openQuote();
            } else {
              setLandingTab("quote");
              chat.openThread(chatId);
            }
          }}
          onClose={() => setActiveModal(null)}
        />
      ) : null}
      {canReadPrices ? (
        <SendQuoteDialog
          open={sendQuoteModal.open}
          onClose={() => setSendQuoteModal({ open: false, quotationId: null })}
          initialQuotationId={sendQuoteModal.quotationId}
          jobTitle={jobTitle}
          client={client}
          onChangeClient={setClient}
          document={document}
          costing={costing}
          lines={costed.lines}
          marginPercent={margin}
          sourceKind={job.sourceKind}
          senderDisplayName={account?.displayName || userName || ""}
          senderEmail={account?.email || ""}
          blocked={blocked}
          blockedHint={blockedHint}
          ensureJob={async (initial) => {
            await chat.ensureJob(initial);
            return getActiveProjectId();
          }}
        />
      ) : null}
      </div>
    </div>
  );
}

function ResizeHandle({
  label,
  value,
  min,
  max,
  getMax,
  defaultValue,
  invert = false,
  collapsed = false,
  collapsedWidth,
  collapseThreshold,
  onCollapsedChange,
  onChange,
  onDraggingChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  getMax?: () => number;
  defaultValue: number;
  invert?: boolean;
  collapsed?: boolean;
  collapsedWidth?: number;
  collapseThreshold?: number;
  onCollapsedChange?: (collapsed: boolean) => void;
  onChange: (next: number) => void;
  onDraggingChange?: (dragging: boolean) => void;
}) {
  const [dragging, setDragging] = useState(false);

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startValue = collapsed && collapsedWidth !== undefined ? collapsedWidth : value;
    const liveMax = getMax ? getMax() : max;
    let isCollapsed = collapsed;
    setDragging(true);
    onDraggingChange?.(true);
    const prevCursor = window.document.body.style.cursor;
    const prevSelect = window.document.body.style.userSelect;
    window.document.body.style.cursor = "col-resize";
    window.document.body.style.userSelect = "none";

    const onMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      const raw = invert ? startValue - delta : startValue + delta;
      if (collapseThreshold !== undefined && onCollapsedChange) {
        if (raw < collapseThreshold) {
          if (!isCollapsed) {
            isCollapsed = true;
            onCollapsedChange(true);
          }
          return;
        }
        if (isCollapsed) {
          isCollapsed = false;
          onCollapsedChange(false);
        }
      }
      onChange(Math.max(min, Math.min(liveMax, Math.round(raw))));
    };

    const finish = () => {
      setDragging(false);
      onDraggingChange?.(false);
      window.document.body.style.cursor = prevCursor;
      window.document.body.style.userSelect = prevSelect;
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", finish);
      target.removeEventListener("pointercancel", finish);
      if (target.hasPointerCapture(event.pointerId)) {
        target.releasePointerCapture(event.pointerId);
      }
    };

    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", finish);
    target.addEventListener("pointercancel", finish);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const liveMax = getMax ? getMax() : max;
    const step = event.shiftKey ? 48 : 16;
    const dir = event.key === "ArrowRight" ? 1 : -1;
    const delta = invert ? -dir * step : dir * step;
    const base = collapsed && collapsedWidth !== undefined ? collapsedWidth : value;
    const raw = base + delta;
    if (collapseThreshold !== undefined && onCollapsedChange) {
      if (raw < collapseThreshold) {
        onCollapsedChange(true);
        return;
      }
      if (collapsed) onCollapsedChange(false);
    }
    onChange(Math.max(min, Math.min(liveMax, raw)));
  }

  function reset() {
    if (collapsed && onCollapsedChange) onCollapsedChange(false);
    onChange(defaultValue);
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={collapsed && collapsedWidth !== undefined ? collapsedWidth : value}
      aria-valuemin={collapsedWidth ?? min}
      aria-valuemax={max}
      tabIndex={0}
      title={collapseThreshold !== undefined ? "Drag border to resize or collapse · double-click to reset" : "Drag border to resize · double-click to reset"}
      onPointerDown={startDrag}
      onDoubleClick={reset}
      onKeyDown={onKeyDown}
      className="group relative z-20 w-0 shrink-0 cursor-col-resize select-none focus-visible:outline-none"
    >
      {/* Generous invisible hit strip centered over the panel border */}
      <span className="absolute inset-y-0 -right-2 -left-2" aria-hidden="true" />
      {/* Accent hover/drag highlight bar directly over the border */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 transition-opacity duration-100 ${
          dragging
            ? "bg-accent opacity-100"
            : "bg-accent/75 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
        }`}
      />
    </div>
  );
}

function RailTabButton({
  icon: Icon,
  label,
  badge,
  active,
  compact = false,
  updated = false,
  spin = false,
  brandSpin = false,
  tone,
  title,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  badge?: string;
  active: boolean;
  compact?: boolean;
  updated?: boolean;
  spin?: boolean;
  brandSpin?: boolean;
  tone?: "danger";
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={label}
      title={title ?? label}
      className={`relative flex w-full items-center gap-2 rounded-lg text-[12.5px] font-medium transition-colors ${
        compact ? "justify-center px-2 py-2" : "justify-start px-2.5 py-1.5"
      } ${
        active
          ? "bg-accent-soft text-accent"
          : "text-muted hover:bg-raised hover:text-ink"
      }`}
    >
      {active ? (
        <span className="absolute inset-y-1.5 left-0 w-[2.5px] rounded-r-full bg-accent" aria-hidden="true" />
      ) : null}
      {brandSpin || spin ? (
        <BrandMark size={15} spinning />
      ) : (
        <Icon size={15} strokeWidth={1.9} aria-hidden="true" className={`shrink-0 ${active ? "text-accent" : "text-muted"}`} />
      )}
      {!compact ? <span className="min-w-0 flex-1 truncate text-left">{label}</span> : null}
      {!compact && badge ? (
        <span
          className={`shrink-0 rounded-full px-1.5 py-px font-mono text-[10px] leading-tight font-semibold ${
            tone === "danger"
              ? "bg-danger-soft text-danger"
              : active
                ? "bg-panel text-accent"
                : "bg-raised text-muted"
          }`}
        >
          {badge}
        </span>
      ) : null}
      {updated && !active ? (
        <span
          aria-label="Updated"
          title="Updated by AI"
          className={`h-1.5 w-1.5 shrink-0 rounded-full bg-brand-blue ${compact ? "absolute top-1.5 right-1.5" : ""}`}
        />
      ) : null}
    </button>
  );
}

function SideItem({
  icon: Icon,
  label,
  open,
  onClick,
  href,
}: {
  icon: LucideIcon;
  label: string;
  open: boolean;
  onClick?: () => void;
  href?: string;
}) {
  const className = `flex items-center rounded-lg text-[13px] font-medium text-ink/75 transition-colors hover:bg-sidebar-raised hover:text-ink ${
    open ? "h-8 w-full min-w-0 flex-1 gap-2.5 px-2" : "h-8 w-8 justify-center"
  }`;
  const content = (
    <>
      <span className="flex w-5 shrink-0 items-center justify-center text-muted" aria-hidden="true">
        <Icon size={15} strokeWidth={1.9} />
      </span>
      {open ? <span className="truncate">{label}</span> : null}
    </>
  );
  if (href) {
    return (
      <Link href={href} title={label} aria-label={label} className={className}>
        {content}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className={`${className} text-left`}>
      {content}
    </button>
  );
}

type Commit = (document: DesignDocument, key?: string) => void;

function BoothMenu({
  document,
  selected,
  onDocument,
  onSelect,
}: {
  document: DesignDocument;
  selected: string | null;
  onDocument: Commit;
  onSelect: (id: string | null) => void;
}) {
  const hasFrame = document.walls.some((wall) => wall.bays.length > 0);
  const floorOn = document.features.some((feature) => feature.type === "floor");
  if (!hasFrame) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-sm leading-6 text-muted">No modular frame on this job. Start from a booth template, or use Elements to edit custom pieces.</p>
      </div>
    );
  }
  return (
    <div className="pb-4">
      <p className="eyebrow px-4 pt-4 pb-2">Envelope</p>
      <div className="grid grid-cols-3 gap-2.5 px-4 pb-3">
        <NumberField label="Width" value={document.envelope.width} onCommit={(width) => onDocument(applyDesignPatch(document, { envelope: { width } }))} />
        <NumberField label="Depth" value={document.envelope.depth} onCommit={(depth) => onDocument(applyDesignPatch(document, { envelope: { depth } }))} />
        <NumberField label="Height" value={document.envelope.height} onCommit={(height) => onDocument(applyDesignPatch(document, { envelope: { height } }))} />
      </div>
      <div className="px-4 pb-4">
        <NumberField label="Module" value={document.module} onCommit={(moduleSize) => onDocument(applyDesignPatch(document, { module: moduleSize }))} />
      </div>
      <p className="eyebrow border-t border-line px-4 pt-4 pb-2">Floor</p>
      <div className="px-4 pb-4">
        <SelectField
          value={floorOn ? "carpet" : "none"}
          onChange={(event) => {
            const features = event.target.value === "carpet"
              ? [...document.features.filter((feature) => feature.type !== "floor"), { id: "floor-1", type: "floor" as const, materialId: "FLR-CARPET" }]
              : document.features.filter((feature) => feature.type !== "floor");
            onDocument(applyDesignPatch(document, { features }));
          }}
        >
          <option value="carpet">Carpet</option>
          <option value="none">None</option>
        </SelectField>
      </div>
      <p className="eyebrow border-t border-line px-4 pt-4 pb-2">Walls</p>
      <div className="space-y-2 px-4">
        {EDGES.map((edge) => {
          const wall = document.walls.find((item) => item.edge === edge);
          const fascia = document.features.some((feature) => feature.type === "fascia" && feature.edge === edge);
          return (
            <details key={edge} className="group overflow-hidden rounded-xl border border-line bg-panel shadow-soft open:border-line-strong open:shadow-float">
              <summary className="flex items-center justify-between px-3.5 py-3 text-sm font-medium capitalize transition-colors hover:bg-raised/60">
                <span className="flex items-center gap-2">
                  <ChevronRight size={14} strokeWidth={2.25} aria-hidden="true" className="chev text-subtle transition-transform duration-200" />
                  {edge}
                </span>
                <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-muted normal-case">{wall?.bays.length ?? 0} bays</span>
              </summary>
              <div className="space-y-2 border-t border-line bg-raised/30 px-3.5 py-3">
                <label className="flex items-center justify-between gap-3 pb-1 text-xs font-medium text-muted">
                  Fascia
                  <div className="w-24">
                    <SelectField compact value={fascia ? "on" : "off"} onChange={() => toggleFascia(document, edge, onDocument)}>
                      <option value="off">Off</option>
                      <option value="on">On</option>
                    </SelectField>
                  </div>
                </label>
                {wall?.bays.map((bay, index) => {
                  const id = `panel:${edge}:${index}`;
                  const isSelected = selected === id;
                  return (
                    <div
                      key={id}
                      className={`flex items-center gap-2.5 rounded-lg border bg-panel px-2.5 py-1.5 transition-all ${isSelected ? "border-accent shadow-[0_0_0_3px_rgb(110_161_255/0.25)]" : "border-line hover:border-line-strong"}`}
                    >
                      <button
                        type="button"
                        aria-label={`Select bay ${index + 1}`}
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold transition-colors ${isSelected ? "bg-accent text-white" : "bg-raised text-muted hover:text-ink"}`}
                        onClick={() => onSelect(isSelected ? null : id)}
                      >
                        {index + 1}
                      </button>
                      <span className={`h-2 w-2 shrink-0 rounded-full ${BAY_DOT[bay.kind]}`} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <SelectField
                          compact
                          value={bay.kind}
                          onChange={(event) => {
                            onSelect(id);
                            onDocument(setBayKind(document, edge, index, event.target.value as Bay["kind"]));
                          }}
                        >
                          <option value="graphic">Graphic</option>
                          <option value="solid">Solid</option>
                          <option value="open">Open</option>
                          <option value="door">Door</option>
                        </SelectField>
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>
          );
        })}
      </div>
    </div>
  );
}

function SelectedBay({
  document,
  selected,
  onDocument,
}: {
  document: DesignDocument;
  selected: string;
  onDocument: Commit;
}) {
  const match = selected.match(/^panel:(back|left|right|front):(\d+)$/);
  if (!match) return null;
  const edge = match[1] as EdgeId;
  const bayIndex = Number(match[2]);
  const actions = [
    { label: "Counter", Icon: Table2, run: () => addCounter(document, edge, bayIndex, onDocument) },
    { label: "Lightbox", Icon: Lightbulb, run: () => addLightbox(document, edge, bayIndex, onDocument) },
    { label: "Spots", Icon: Lamp, run: () => addSpots(document, edge, bayIndex, onDocument) },
  ];
  return (
    <div className="animate-rise border-b border-accent-line bg-accent-soft/60 px-4 py-3.5">
      <p className="flex items-center gap-2 text-xs font-semibold text-accent capitalize">
        <Check size={13} strokeWidth={2.75} aria-hidden="true" />
        {edge} · bay {bayIndex + 1}
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {actions.map(({ label, Icon, run }) => (
          <button
            key={label}
            type="button"
            className="flex flex-col items-center gap-1.5 rounded-xl border border-accent-line bg-panel px-1 py-2.5 text-[11px] font-medium text-ink shadow-soft transition-all hover:-translate-y-px hover:border-accent hover:text-accent hover:shadow-float"
            onClick={run}
          >
            <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function toggleFascia(document: DesignDocument, edge: EdgeId, onDocument: Commit) {
  const existing = document.features.some((feature) => feature.type === "fascia" && feature.edge === edge);
  const features = existing
    ? document.features.filter((feature) => !(feature.type === "fascia" && feature.edge === edge))
    : [...document.features, { id: `fascia-${edge}`, type: "fascia" as const, edge, height: 400 }];
  onDocument(applyDesignPatch(document, { features }));
}

function addCounter(document: DesignDocument, edge: EdgeId, bayIndex: number, onDocument: Commit) {
  const id = `counter-${edge}-${bayIndex}`;
  const features = document.features.filter((feature) => feature.id !== id);
  onDocument(applyDesignPatch(document, {
    features: [...features, { id, type: "counter", edge, bayIndex, width: Math.max(document.module - 40, 100), depth: 600, height: 1100 }],
  }));
}

function addLightbox(document: DesignDocument, edge: EdgeId, bayIndex: number, onDocument: Commit) {
  const withBay = setBayKind(document, edge, bayIndex, "graphic");
  const id = `lightbox-${edge}-${bayIndex}`;
  const features = withBay.features.filter((feature) => feature.id !== id);
  onDocument(applyDesignPatch(withBay, { features: [...features, { id, type: "lightbox", edge, bayIndex }] }));
}

function addSpots(document: DesignDocument, edge: EdgeId, bayIndex: number, onDocument: Commit) {
  const id = `spots-${edge}-${bayIndex}`;
  const features = document.features.filter((feature) => feature.id !== id);
  onDocument(applyDesignPatch(document, { features: [...features, { id, type: "spotlight", edge, bayIndex, count: 2 }] }));
}
