"use client";

import {
  Aperture,
  ArrowLeft,
  Box,
  Boxes,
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
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Receipt,
  RectangleHorizontal,
  Ruler,
  Scissors,
  Settings,
  SlidersHorizontal,
  SquarePen,
  Table2,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { BlenderLink } from "@/components/workspace/blender-link";
import { BrandLogo, BrandMark } from "@/components/workspace/brand";
import { CheckPanel } from "@/components/workspace/check-panel";
import { CostPanel } from "@/components/workspace/cost-panel";
import {
  ChatConversation,
  ChatList,
  ChatProvider,
  readSimulation,
  useChatStudio,
  type ChatComposerHandle,
  type ChatPanel,
} from "@/components/workspace/chat-panel";
import { ClientPicker, NO_CLIENT, type ChatClient } from "@/components/workspace/client-picker";
import { CuttingPreview } from "@/components/workspace/cutting-preview";
import { EditPanel } from "@/components/workspace/edit-panel";
import { EditorToolbar } from "@/components/workspace/editor-toolbar";
import { DEFAULT_SNAP, type GizmoMode, type PickModifiers, type SnapSetting } from "@/components/workspace/editor-types";
import { NumberField, SelectField } from "@/components/workspace/fields";
import { DrawingsPreview, QuotePreview, SimulationPreview, type DrawingSheet } from "@/components/workspace/preview";
import { ProjectFiles } from "@/components/workspace/project-files";
import { TemplatesPanel } from "@/components/workspace/templates-panel";
import { jobBrief } from "@/lib/ai/job-brief";
import { providerById } from "@/lib/ai/models";
import { addModelFile } from "@/lib/files/add-model";
import type { OpenedProject } from "@/lib/files/project-file";
import { formatCents } from "@/lib/format";
import { getAssets, restoreAssets } from "@/lib/studio/assets";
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
import { applyCosting } from "@/lib/systems/costing";
import { compileDesign } from "@/lib/systems/modular/compile";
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
import { produceDesign } from "@/lib/systems/modular/produce";
import { EDGES, type Bay, type DesignDocument, type EdgeId } from "@/lib/systems/modular/schema";
import { hasBlockingIssues } from "@/lib/systems/modular/validate";
import { clientSections, quoteTotals } from "@/lib/systems/sections";
import type { Template, TemplateResult } from "@/lib/systems/templates";

const Viewport = dynamic(() => import("@/components/workspace/viewport"), {
  ssr: false,
  loading: () => <div className="h-full bg-raised" />,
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

const sidebarStore = createBoolStore("proink.sidebarOpen", true);
const drawerStore = createBoolStore("proink.drawerOpen", true);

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

export default function Studio({ userName }: { userName?: string }) {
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
    >
      <Workspace actionsRef={actions} userName={userName} />
    </ChatProvider>
  );
}

type SignalSnapshot = {
  threadId: string;
  ready: boolean;
  opening: boolean;
  messageCount: number;
  priceSig: string;
  modelSig: string;
  boardsSig: string;
  checksSig: string;
  simSig: string;
  generating: boolean;
};

function Workspace({ actionsRef, userName }: { actionsRef: RefObject<Actions>; userName?: string }) {
  const chat = useChatStudio();
  const document = useSyncExternalStore(subscribeBooth, getBooth, getServerBooth);
  const rawSelection = useSyncExternalStore(subscribeSelection, getSelection, getServerSelection);
  const priceBook = useSyncExternalStore(subscribePriceBook, getPriceBook, getServerPriceBook);
  const costing = useSyncExternalStore(subscribeCosting, getCosting, getServerCosting);

  const sidebarOpen = useSyncExternalStore(sidebarStore.subscribe, sidebarStore.read, sidebarStore.server);
  const drawerOpen = useSyncExternalStore(drawerStore.subscribe, drawerStore.read, drawerStore.server);

  const [activeTab, setActiveTab] = useState<WorkspaceTab | null>(null);
  const [railPinned, setRailPinned] = useState(false);
  const [updatedTabs, setUpdatedTabs] = useState<ReadonlySet<WorkspaceTab>>(() => new Set());
  const [filesOpen, setFilesOpen] = useState(false);

  const [drawerTool, setDrawerTool] = useState<DrawerTool>("edit");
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
  const setClient = (next: ChatClient) => setJob({ client: next });
  const setMargin = (next: number) => setJob({ margin: next });
  const jobTitle = client.name || "Exhibition booth";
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

  const model = useMemo(() => compileDesign(document), [document]);
  const production = useMemo(() => produceDesign(document, seedCatalog(), priceBook), [document, priceBook]);
  const blocked = hasBlockingIssues(production.issues);
  const blockedHint = "Fix the errors in Checks first. The production check blocks these files until a serious finding is fixed or accepted.";
  const errorCount = production.issues.filter((issue) => issue.severity === "error").length;
  const costed = useMemo(() => applyCosting(production.lines, costing), [production.lines, costing]);

  const hasSuggestedCosts = (costing.review?.suggestions.length ?? 0) > 0;
  const isPriced = costed.lines.length > 0 || hasSuggestedCosts;
  const hasDesign = document.parts.length > 0 || document.walls.some((wall) => wall.bays.length > 0);

  const totalCents = useMemo(
    () => quoteTotals(clientSections(document, costed.lines, margin, costing.quote, costing.sections), 0).sellCents,
    [document, costed.lines, margin, costing.quote, costing.sections],
  );
  const totalBoards = useMemo(
    () => production.cutting.groups.reduce((sum, group) => sum + group.boards.length, 0),
    [production.cutting.groups],
  );

  const liveSimulation = useMemo(() => readSimulation(chat.messages), [chat.messages]);
  const savedSimulation = useSyncExternalStore(subscribeSimulation, getSimulation, getServerSimulation);
  const simulation = { ...liveSimulation, image: liveSimulation.image ?? savedSimulation };
  const generating = simulation.pending;

  // --- Smart tab landing, auto-follow from empty starter, and non-intrusive Updated dots ------
  const currentSignals: SignalSnapshot = {
    threadId: chat.activeId,
    ready: chat.ready,
    opening: chat.opening,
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
      if (threadSwitched) {
        // Switching jobs or loading fresh keeps Chat centered and calm; the workspace rail shows all outputs ready to open.
        setUpdatedTabs(new Set());
        setFileError(null);
        setActiveTab(null);
      } else if (generating && !prevSignals.generating) {
        setActiveTab("simulation");
        setUpdatedTabs((current) => {
          if (!current.has("simulation")) return current;
          const next = new Set(current);
          next.delete("simulation");
          return next;
        });
      } else {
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

  const started = chat.messages.length > 0 || activeTab !== null || isPriced || hasDesign || Boolean(simulation.image) || generating;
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
        setJob({ client: NO_CLIENT, margin: 20, sourceKind: "description" });
        setActiveTab(null);
        setRailPinned(false);
        setUpdatedTabs(new Set());
        setFileError(null);
      },
    };
  });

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
    setSelection(EMPTY_IDS);
    setFilesOpen(false);
    selectTab("model");
  }

  async function addModel(file: File) {
    const added = await addModelFile(document, file);
    commit(added.document);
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
    setSelection(result.ids);
    selectTab("model");
    showDrawer(template.kind === "scene" ? "booth" : "edit");
  }

  // Global layout shortcuts (Cmd/Ctrl+B sidebar, Cmd/Ctrl+J or Cmd/Ctrl+L return to chat, Esc closes modal)
  useEffect(() => {
    function onGlobalKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && filesOpen) {
        event.preventDefault();
        setFilesOpen(false);
        return;
      }
      const command = event.metaKey || event.ctrlKey;
      if (!command || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "b") {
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
  }, [filesOpen]);

  // 3D Editor shortcuts
  useEffect(() => {
    if (activeTab !== "model" || filesOpen) return;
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

  return (
    <div className="flex h-dvh overflow-hidden bg-bg text-ink">
      {/* Far Left: collapsible Jobs & Settings sidebar */}
      <aside className={`flex shrink-0 flex-col overflow-hidden border-r border-sidebar-line bg-sidebar transition-[width] duration-200 ease-out ${sidebarOpen ? "w-56 xl:w-60" : "w-14"}`}>
        <div className={`flex h-11 shrink-0 items-center ${sidebarOpen ? "justify-between px-3" : "justify-center"}`}>
          {sidebarOpen ? (
            <button
              type="button"
              onClick={() => setActiveTab(hasDesign || isPriced || simulation.image ? activeTab : null)}
              className="flex items-center rounded-md py-0.5 text-left"
            >
              <BrandLogo height={22} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => sidebarStore.write(!sidebarOpen)}
            aria-label={sidebarOpen ? "Collapse sidebar (⌘B)" : "Expand sidebar (⌘B)"}
            title={sidebarOpen ? "Collapse sidebar (⌘B)" : "Expand sidebar (⌘B)"}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-sidebar-raised hover:text-ink"
          >
            {sidebarOpen ? <PanelLeftClose size={15} strokeWidth={2} aria-hidden="true" /> : <PanelLeftOpen size={15} strokeWidth={2} aria-hidden="true" />}
          </button>
        </div>

        <div className={`pt-1 pb-2 ${sidebarOpen ? "pl-2.5 pr-3" : "flex justify-center px-2"}`}>
          <button
            type="button"
            onClick={() => chat.newChat()}
            title="New chat"
            aria-label="New chat"
            className={`flex items-center rounded-xl border border-line bg-panel text-[13px] font-medium text-ink shadow-soft transition-colors hover:border-accent-line hover:bg-accent-soft/60 hover:text-accent ${
              sidebarOpen ? "w-full gap-2 px-3 py-2 text-left" : "h-9 w-9 justify-center"
            }`}
          >
            <SquarePen size={15} strokeWidth={2} aria-hidden="true" className="shrink-0 text-accent" />
            {sidebarOpen ? <span>New chat</span> : null}
          </button>
        </div>

        {sidebarOpen ? <ChatList /> : <div className="flex-1" />}

        <div className={`flex shrink-0 items-center border-t border-sidebar-line p-2 ${sidebarOpen ? "" : "justify-center"}`}>
          <SideItem icon={Settings} label="Settings" open={sidebarOpen} href="/settings" />
        </div>
      </aside>

      {/* Main area: minimal top bar + focused center (Chat OR active Workspace screen) + right vertical workspace rail */}
      <main className="flex min-w-0 flex-1 flex-col bg-bg">
        {/* Single minimal white top bar */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line bg-panel px-3.5">
          <div className="flex min-w-0 items-center gap-2">
            {activeTab !== null ? (
              <>
                <button
                  type="button"
                  onClick={backToChat}
                  title="Return to chat (⌘J)"
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border border-accent-line bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent transition-colors hover:bg-accent hover:text-on-accent"
                >
                  {chat.busy ? (
                    <BrandMark size={14} spinning />
                  ) : (
                    <ArrowLeft size={13} strokeWidth={2.25} aria-hidden="true" />
                  )}
                  <span>Back to chat</span>
                  {chat.questionOpen ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-brand-yellow" aria-label="Question waiting in chat" />
                  ) : null}
                </button>
                <span className="h-4 w-px shrink-0 bg-line" aria-hidden="true" />
                <ClientPicker value={client} onChange={setClient} />
              </>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isPriced ? (
              <button
                type="button"
                onClick={() => toggleTab("price")}
                title={activeTab === "price" ? "Back to chat" : "Open Price breakdown"}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                  activeTab === "price"
                    ? "border-accent-line bg-accent-soft text-accent"
                    : "border-line bg-panel text-ink hover:border-line-strong hover:bg-raised"
                }`}
              >
                <span className="text-[11px] text-muted">Total</span>
                <span className="font-mono font-semibold tabular-nums">{formatCents(totalCents)}</span>
              </button>
            ) : null}

            {errorCount > 0 ? (
              <button
                type="button"
                onClick={() => selectTab("checks")}
                title={blockedHint}
                className="flex items-center gap-1 rounded-lg border border-danger/30 bg-danger-soft px-2.5 py-1 text-xs font-medium text-danger transition-opacity hover:opacity-90"
              >
                <TriangleAlert size={12} strokeWidth={2.25} aria-hidden="true" />
                {errorCount} {errorCount === 1 ? "error" : "errors"}
              </button>
            ) : null}

            {!started ? (
              <button
                type="button"
                onClick={() => setRailPinned((open) => !open)}
                aria-pressed={showWorkspaceRail}
                aria-label={showWorkspaceRail ? "Hide workspace menu" : "Show workspace menu"}
                title={showWorkspaceRail ? "Hide workspace menu" : "Show workspace menu"}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  showWorkspaceRail
                    ? "border-accent-line bg-accent-soft text-accent"
                    : "border-line bg-panel text-muted hover:border-line-strong hover:bg-raised hover:text-ink"
                }`}
              >
                <LayoutGrid size={13} strokeWidth={2} aria-hidden="true" />
                <span className="hidden sm:inline">Workspace</span>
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

        {/* Body: Focused Center (Chat OR active Workspace screen) + Right Workspace Menu Rail */}
        <div className="flex min-h-0 flex-1">
          {/* Center: Full focused Chat when activeTab === null; replaced by the focused Workspace view when selected */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg">
            {activeTab === null ? (
              <ChatConversation userName={userName} composerRef={composerRef} />
            ) : null}

            {activeTab === "price" ? (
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
                  downloading={filePending === "quote"}
                />
              </div>
            ) : null}

            {activeTab === "quote" ? (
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
                onOpenPrice={() => selectTab("price")}
                onOpenChecks={() => selectTab("checks")}
              />
            ) : null}

            {activeTab === "simulation" ? (
              <SimulationPreview
                image={simulation.image}
                pending={generating}
                error={simulation.error}
                onDownload={downloadSimulation}
                onStartSimulation={() => {
                  backToChat();
                  requestAnimationFrame(() => composerRef.current?.startSimulation());
                }}
                onEdit={chat.providerReady && chat.imageReady ? chat.requestSimulationEdit : undefined}
                notice={chat.imageKeyMissing ? `Add ${providerById("google")?.env ?? "GOOGLE_GENERATIVE_AI_API_KEY"} to .env.local and restart to generate or edit a simulation.` : undefined}
              />
            ) : null}

            {activeTab === "boards" ? (
              <CuttingPreview
                plan={production.cutting}
                blocked={blocked}
                blockedHint={blockedHint}
                onOpenChecks={() => selectTab("checks")}
                onOpenModel={() => selectTab("model")}
              />
            ) : null}

            {activeTab === "drawings" ? (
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
            ) : null}

            {activeTab === "checks" ? (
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
            ) : null}

            {activeTab === "model" ? (
              <div className="flex min-h-0 flex-1">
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
                    onPick={pick}
                    onTransform={transform}
                  />

                  <div className="absolute top-3 left-3 flex gap-0.5 rounded-lg border border-line bg-panel/90 p-0.5 shadow-soft backdrop-blur-md">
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
                    <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-panel/95 px-3 py-2 shadow-float backdrop-blur-md">
                      <p className="flex items-center gap-2 text-[11px] text-muted">
                        <BrandMark size={15} spinning />
                        Assembling {document.parts.length} pieces…
                      </p>
                      <button type="button" onClick={chat.stop} className="rounded-lg border border-line px-2.5 py-1.5 text-[11px] font-medium text-muted hover:bg-raised hover:text-ink">
                        Stop
                      </button>
                    </div>
                  ) : document.parts.length > 0 && !document.assembled ? (
                    <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-panel/95 px-3 py-2 shadow-float backdrop-blur-md">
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

                  <div className="absolute top-3 right-3 flex flex-col items-end gap-1.5">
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

                {/* Right: Side-by-side collapsible CAD Inspector (Elements / Templates / Frame) */}
                {drawerOpen ? (
                  <aside className="flex w-[300px] shrink-0 flex-col border-l border-line bg-panel xl:w-[340px]">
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
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Right: Slim vertical Workspace menu (once job has started or user toggles Workspace) */}
          {showWorkspaceRail ? (
            <nav
              aria-label="Workspace views"
              className="animate-slide-in flex w-12 shrink-0 flex-col border-l border-line bg-panel py-2.5 lg:w-[172px]"
            >
              <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-1.5 lg:px-2">
                <div className="space-y-0.5">
                  <RailTabButton
                    icon={MessageSquare}
                    brandSpin={chat.busy && activeTab !== null}
                    label="Chat"
                    badge={activeTab !== null && chat.questionOpen ? "!" : undefined}
                    active={activeTab === null}
                    onClick={backToChat}
                  />
                </div>

                <div className="space-y-0.5">
                  <p className="hidden items-center gap-1.5 px-2 pb-1 text-[10px] font-semibold tracking-wider text-subtle uppercase lg:flex">
                    <span className="h-1.5 w-1.5 rounded-full bg-brand-blue" aria-hidden="true" />
                    Client quote
                  </p>
                  <RailTabButton
                    icon={Receipt}
                    label="Price"
                    badge={isPriced ? String(costed.lines.length) : undefined}
                    active={activeTab === "price"}
                    updated={updatedTabs.has("price")}
                    onClick={() => toggleTab("price")}
                  />
                  <RailTabButton
                    icon={filePending === "quote" ? Loader2 : FileText}
                    spin={filePending === "quote"}
                    label="Quotation"
                    tone={blocked ? "danger" : undefined}
                    badge={blocked ? "!" : undefined}
                    title={blocked ? blockedHint : undefined}
                    active={activeTab === "quote"}
                    updated={updatedTabs.has("quote")}
                    onClick={() => (activeTab === "quote" ? backToChat() : openQuote())}
                  />
                  <RailTabButton
                    icon={Aperture}
                    brandSpin={generating}
                    label="Simulation"
                    badge={generating ? "…" : simulation.image ? "Ready" : undefined}
                    active={activeTab === "simulation"}
                    updated={updatedTabs.has("simulation")}
                    onClick={() => toggleTab("simulation")}
                  />
                </div>

                <div className="space-y-0.5">
                  <p className="hidden items-center gap-1.5 px-2 pb-1 text-[10px] font-semibold tracking-wider text-subtle uppercase lg:flex">
                    <span className="h-1.5 w-1.5 rounded-full bg-brand-yellow" aria-hidden="true" />
                    Workshop
                  </p>
                  <RailTabButton
                    icon={Box}
                    label="3D & Edit"
                    badge={document.parts.length > 0 ? String(document.parts.length) : undefined}
                    active={activeTab === "model"}
                    updated={updatedTabs.has("model")}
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
                    onClick={() => (activeTab === "drawings" ? backToChat() : openDrawings())}
                  />
                  <RailTabButton
                    icon={ListChecks}
                    label="Checks"
                    badge={errorCount > 0 ? String(errorCount) : undefined}
                    tone={errorCount > 0 ? "danger" : undefined}
                    active={activeTab === "checks"}
                    updated={updatedTabs.has("checks")}
                    onClick={() => toggleTab("checks")}
                  />
                </div>
              </div>

              <div className="mt-2 border-t border-line px-1.5 pt-2 lg:px-2">
                <RailTabButton
                  icon={FolderOpen}
                  label="Files"
                  title="Save stand (.zip), open a saved project, or import 3D file"
                  active={filesOpen}
                  onClick={() => setFilesOpen(true)}
                />
              </div>
            </nav>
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
    </div>
  );
}

function RailTabButton({
  icon: Icon,
  label,
  badge,
  active,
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
      className={`relative flex w-full items-center justify-center gap-2 rounded-lg px-2 py-2 text-[12.5px] font-medium transition-colors lg:justify-start lg:px-2.5 lg:py-1.5 ${
        active
          ? "bg-accent-soft text-accent"
          : "text-muted hover:bg-raised hover:text-ink"
      }`}
    >
      {active ? (
        <span className="absolute inset-y-1.5 left-0 w-[2.5px] rounded-r-full bg-accent" aria-hidden="true" />
      ) : null}
      {brandSpin ? (
        <BrandMark size={15} spinning />
      ) : (
        <Icon size={15} strokeWidth={1.9} aria-hidden="true" className={`shrink-0 ${spin ? "animate-spin" : ""} ${active ? "text-accent" : "text-muted"}`} />
      )}
      <span className="hidden min-w-0 flex-1 truncate text-left lg:inline">{label}</span>
      {badge ? (
        <span
          className={`hidden shrink-0 rounded-full px-1.5 py-px font-mono text-[10px] leading-tight font-semibold lg:inline ${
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
          className="absolute top-1.5 right-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-blue lg:static"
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
  const className = `flex items-center rounded-lg text-[13px] text-ink transition-colors hover:bg-sidebar-raised ${open ? "w-full gap-2.5 px-2.5 py-1.5" : "h-8 w-8 justify-center"}`;
  const content = (
    <>
      <Icon size={15} strokeWidth={1.9} aria-hidden="true" className="shrink-0 text-muted" />
      {open ? label : null}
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
