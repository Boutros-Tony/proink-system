"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Download,
  FileText,
  ImagePlus,
  Layers,
  LayoutGrid,
  Lock,
  Maximize2,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandMark } from "@/components/workspace/brand";
import { ClientPicker, NO_CLIENT, type ChatClient } from "@/components/workspace/client-picker";
import { CustomPiecesEditor } from "@/components/workspace/manual-pricing/custom-pieces-editor";
import {
  deckCardsForItem,
  DeckCardView,
  STEP_META,
  summarizeStep,
  type DeckCardId,
} from "@/components/workspace/manual-pricing/item-sections";
import { StandsBrowser } from "@/components/workspace/manual-pricing/stands-browser";
import { QuotePaper } from "@/components/workspace/preview";
import { compileManualQuote, generatedPiecesForItem } from "@/lib/manual-pricing/compile";
import { createBlankManualItem, createBlankManualQuote } from "@/lib/manual-pricing/presets";
import {
  activeWizardStepsForItem,
  readManualConfig,
  type ChecklistStepId,
  type ManualItemConfig,
  type ManualQuoteConfig,
} from "@/lib/manual-pricing/schema";
import { clientMarginFor } from "@/lib/studio/clients";
import {
  deleteManualQuoteProject,
  loadManualQuoteProject,
  loadManualStands,
  saveManualQuoteProject,
  type SavedManualStand,
} from "@/lib/studio/cloud";
import { formatPrice } from "@/lib/studio/permissions";
import { issueQuote } from "@/lib/studio/quotes";
import { useCanReadPrices } from "@/lib/studio/use-access";
import { applyCosting, emptyCosting, type Costing } from "@/lib/systems/costing";
import type { PriceBook } from "@/lib/systems/materials";
import { createEmptyDesign } from "@/lib/systems/modular/patch";
import type { DesignDocument } from "@/lib/systems/modular/schema";
import { clientSections, quoteTotals, sectionCode, type QuoteMeta } from "@/lib/systems/sections";

type ScreenMode = "browser" | "editor" | "quotation";
type ActiveDeckView = DeckCardId | "review";

function isSectionDone(step: ChecklistStepId, config: ManualQuoteConfig, item: ManualItemConfig): boolean {
  if (step === "delivery_labor") return config.deliveryConfirmed;
  return item.answeredSteps.includes(step);
}

function firstCardForSection(
  item: ManualItemConfig,
  section: ChecklistStepId,
  includeClient = false,
): DeckCardId {
  const cards = deckCardsForItem(item, includeClient);
  return cards.find((c) => c.section === section)?.id ?? (includeClient ? "basics_client" : "basics_size");
}

function initialCardForItem(
  config: ManualQuoteConfig,
  item: ManualItemConfig,
  includeClient = false,
  hasClient = false,
): ActiveDeckView {
  const sections = activeWizardStepsForItem(item);
  const firstPendingSection = sections.find((s) => !isSectionDone(s, config, item));
  if (!firstPendingSection) return "review";
  if (firstPendingSection === "basics" && includeClient && hasClient) {
    return "basics_size";
  }
  return firstCardForSection(item, firstPendingSection, includeClient);
}

export function ManualPricingPanel({
  priceBook,
  onClose,
}: {
  priceBook: PriceBook;
  onClose: () => void;
}) {
  const canReadPrices = useCanReadPrices();

  const [screenMode, setScreenMode] = useState<ScreenMode>("browser");
  const [savedStands, setSavedStands] = useState<SavedManualStand[]>([]);
  const [standsLoading, setStandsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Completely standalone Manual Quote state — never touches Studio AI chat or dashboard!
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<DesignDocument>(() => createEmptyDesign());
  const [activeCosting, setActiveCosting] = useState<Costing>(() => emptyCosting());
  const [activeClient, setActiveClient] = useState<ChatClient>(NO_CLIENT);
  const [activeMargin, setActiveMargin] = useState<number>(20);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [activeCard, setActiveCard] = useState<ActiveDeckView | null>(null);
  const [slideDir, setSlideDir] = useState<"next" | "prev">("next");
  const [cardReady, setCardReady] = useState(false);
  const [cardHint, setCardHint] = useState("");
  const [referenceImageUrl, setReferenceImageUrl] = useState<string | null>(null);
  const [photoZoomed, setPhotoZoomed] = useState(false);
  const [savingQuote, setSavingQuote] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const inFlightSaveRef = useRef<Promise<string | null> | null>(null);

  const config = useMemo(() => readManualConfig(activeCosting.manual), [activeCosting.manual]);
  const activeTitle = useMemo(() => {
    const customTitle = activeCosting.quote.title.trim();
    if (customTitle) return customTitle;
    return config?.items[0]?.name?.trim() || "Custom Stand";
  }, [activeCosting.quote.title, config]);

  // Keep latest draft snapshot in a ref so debounced/explicit saves always persist fresh data
  const draftRef = useRef({
    projectId: activeProjectId,
    title: activeTitle,
    client: activeClient,
    margin: activeMargin,
    document: activeDoc,
    costing: activeCosting,
    hasManual: Boolean(config),
  });
  useEffect(() => {
    draftRef.current = {
      projectId: activeProjectId,
      title: activeTitle,
      client: activeClient,
      margin: activeMargin,
      document: activeDoc,
      costing: activeCosting,
      hasManual: Boolean(config),
    };
  }, [activeProjectId, activeTitle, activeClient, activeMargin, activeDoc, activeCosting, config]);

  const costed = useMemo(() => applyCosting([], activeCosting), [activeCosting]);
  const pricedSections = useMemo(
    () => clientSections(activeDoc, costed.lines, activeMargin, activeCosting.quote, activeCosting.sections),
    [activeDoc, costed.lines, activeMargin, activeCosting.quote, activeCosting.sections],
  );
  const totals = useMemo(
    () => quoteTotals(pricedSections, activeCosting.quote.vatPercent),
    [pricedSections, activeCosting.quote.vatPercent],
  );
  const totalCents = totals.sellCents;

  // Load saved quotes on mount & silently refresh whenever returning to the browser
  useEffect(() => {
    if (screenMode !== "browser") return;
    let cancelled = false;
    loadManualStands()
      .then((list) => {
        if (!cancelled) setSavedStands(list);
      })
      .catch(() => {
        // Keep current list on transient network error
      })
      .finally(() => {
        if (!cancelled) setStandsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [screenMode]);

  // Press "/" in browser to focus the top search bar (Figma-style)
  useEffect(() => {
    if (screenMode !== "browser") return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      if (event.key === "/") {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [screenMode]);

  useEffect(() => {
    if (!savedNotice) return;
    const timer = window.setTimeout(() => setSavedNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [savedNotice]);

  // Clear pending debounce timer on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  /** Persist the active manual quote directly to studio_projects (never creates a chat). */
  const persistActiveQuote = useCallback(async (): Promise<string | null> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (inFlightSaveRef.current) {
      await inFlightSaveRef.current;
    }
    const snap = draftRef.current;
    if (!snap.hasManual) return snap.projectId;
    const task = (async () => {
      const saved = await saveManualQuoteProject({
        projectId: snap.projectId,
        title: snap.title,
        client: snap.client,
        marginPercent: snap.margin,
        document: snap.document,
        costing: snap.costing,
      });
      dirtyRef.current = false;
      draftRef.current.projectId = saved.projectId;
      setActiveProjectId(saved.projectId);
      return saved.projectId;
    })().finally(() => {
      inFlightSaveRef.current = null;
    });
    inFlightSaveRef.current = task;
    return task;
  }, []);

  const scheduleAutoSave = useCallback(() => {
    dirtyRef.current = true;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void persistActiveQuote().catch(() => {
        // Explicit Save / Download will retry and surface any error
      });
    }, 800);
  }, [persistActiveQuote]);

  // Merge live in-memory active quote into the browser list so updates appear immediately
  const mergedStands = useMemo<SavedManualStand[]>(() => {
    if (!config || !activeProjectId) return savedStands;
    const liveEntry: SavedManualStand = {
      projectId: activeProjectId,
      title: activeTitle,
      clientId: activeClient.id,
      clientName: activeClient.name || "",
      marginPercent: activeMargin,
      updatedAt: new Date().toISOString(),
      manual: config,
      totalCents: canReadPrices ? totalCents : null,
    };
    const withoutActive = savedStands.filter((s) => s.projectId !== activeProjectId);
    return [liveEntry, ...withoutActive];
  }, [savedStands, config, activeProjectId, activeTitle, activeClient, activeMargin, canReadPrices, totalCents]);

  const handleReadyChange = useCallback((ready: boolean, hint: string) => {
    setCardReady(ready);
    setCardHint(hint);
  }, []);

  const loadPhotoFile = useCallback((file: File | null | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setReferenceImageUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }, []);

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const entry of Array.from(items)) {
        if (entry.type.startsWith("image/")) {
          const file = entry.getAsFile();
          if (file) {
            loadPhotoFile(file);
            break;
          }
        }
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [loadPhotoFile]);

  const activeItem = useMemo(() => {
    if (!config || config.items.length === 0) return null;
    return config.items.find((item) => item.id === selectedItemId) ?? config.items[0];
  }, [config, selectedItemId]);

  const preview = useMemo(() => {
    if (!config) return null;
    return compileManualQuote(config, priceBook, activeDoc, activeCosting);
  }, [config, priceBook, activeDoc, activeCosting]);

  const isPrimaryItem = Boolean(config && activeItem && config.items[0]?.id === activeItem.id);
  const hasClient = Boolean(activeClient.name.trim());

  const visibleSections = useMemo(
    () => (activeItem ? activeWizardStepsForItem(activeItem) : []),
    [activeItem],
  );

  const deckCards = useMemo(
    () => (activeItem ? deckCardsForItem(activeItem, isPrimaryItem) : []),
    [activeItem, isPrimaryItem],
  );

  const effectiveView: ActiveDeckView = useMemo(() => {
    if (!config || !activeItem) return "basics_client";
    if (activeCard === null) return initialCardForItem(config, activeItem, isPrimaryItem, hasClient);
    if (activeCard === "review") {
      const allDone = visibleSections.every((s) => isSectionDone(s, config, activeItem));
      return allDone ? "review" : initialCardForItem(config, activeItem, isPrimaryItem, hasClient);
    }
    if (!deckCards.some((c) => c.id === activeCard)) {
      return initialCardForItem(config, activeItem, isPrimaryItem, hasClient);
    }
    return activeCard;
  }, [activeCard, config, activeItem, visibleSections, deckCards, isPrimaryItem, hasClient]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [effectiveView, selectedItemId]);

  const generatedPieces = useMemo(
    () => (activeItem ? generatedPiecesForItem(activeItem) : []),
    [activeItem],
  );

  const firstPendingOtherItem = useMemo(() => {
    if (!config || !activeItem) return null;
    return (
      config.items.find((item) => {
        if (item.id === activeItem.id) return false;
        const itemSteps = activeWizardStepsForItem(item).filter((s) => s !== "delivery_labor");
        return itemSteps.some((step) => !item.answeredSteps.includes(step));
      }) ?? null
    );
  }, [config, activeItem]);

  const applyConfig = useCallback(
    (nextConfig: ManualQuoteConfig) => {
      const compiled = compileManualQuote(nextConfig, priceBook, activeDoc, activeCosting);
      setActiveDoc(compiled.document);
      setActiveCosting(compiled.costing);
      scheduleAutoSave();
    },
    [priceBook, activeDoc, activeCosting, scheduleAutoSave],
  );

  const handleClientChange = useCallback(
    (next: ChatClient) => {
      setActiveClient(next);
      setActiveMargin(clientMarginFor(next));
      scheduleAutoSave();
    },
    [scheduleAutoSave],
  );

  function updateQuoteMeta(patch: Partial<QuoteMeta>) {
    setActiveCosting((prev) => ({
      ...prev,
      quote: { ...prev.quote, ...patch },
    }));
    scheduleAutoSave();
  }

  /** Create a brand new standalone blank Quote directly (zero templates, zero chat!). */
  function startNewCustomQuote() {
    if (dirtyRef.current && draftRef.current.hasManual) {
      void persistActiveQuote().catch(() => undefined);
    }
    const fresh = createBlankManualQuote("custom");
    const compiled = compileManualQuote(fresh, priceBook, createEmptyDesign(), emptyCosting());
    setActiveProjectId(null);
    setActiveClient(NO_CLIENT);
    setActiveMargin(20);
    setActiveDoc(compiled.document);
    setActiveCosting(compiled.costing);
    setSelectedItemId(fresh.items[0].id);
    setSlideDir("next");
    setActiveCard("basics_client");
    setReferenceImageUrl(null);
    setPdfError(null);
    dirtyRef.current = false;
    setScreenMode("editor");
  }

  /** Add another blank item to the current quote in 1 click (skips Client since quote already has one). */
  function addAnotherCustomItem() {
    if (!config) return;
    const nextNumber = config.items.length + 1;
    const added = createBlankManualItem("custom", `Item ${nextNumber}`);
    const next: ManualQuoteConfig = { ...config, items: [...config.items, added] };
    setSelectedItemId(added.id);
    setSlideDir("next");
    setActiveCard("basics_size");
    applyConfig(next);
  }

  /** Open an existing saved quote directly into either Editor or Quotation PDF screen. */
  async function openQuoteFromBrowser(stand: SavedManualStand, targetMode: "editor" | "quotation") {
    if (dirtyRef.current && draftRef.current.hasManual) {
      void persistActiveQuote().catch(() => undefined);
    }
    setPdfError(null);
    setSelectedItemId(null);
    setActiveCard(null);
    setSlideDir("next");
    setReferenceImageUrl(null);
    setScreenMode(targetMode);

    if (stand.projectId === activeProjectId && config) {
      return;
    }

    setQuoteLoading(true);
    try {
      const loaded = await loadManualQuoteProject(stand.projectId);
      if (!loaded) {
        setScreenMode("browser");
        return;
      }
      const loadedManual = readManualConfig(loaded.costing.manual);
      const nextCosting = loadedManual
        ? compileManualQuote(loadedManual, priceBook, loaded.document, loaded.costing).costing
        : loaded.costing;
      setActiveProjectId(loaded.projectId);
      setActiveClient({ id: loaded.clientId, name: loaded.clientName });
      setActiveMargin(loaded.marginPercent);
      setActiveDoc(loaded.document);
      setActiveCosting(nextCosting);
      dirtyRef.current = false;
    } finally {
      setQuoteLoading(false);
    }
  }

  async function deleteQuoteFromBrowser(stand: SavedManualStand) {
    await deleteManualQuoteProject(stand.projectId);
    setSavedStands((prev) => prev.filter((s) => s.projectId !== stand.projectId));
    if (stand.projectId === activeProjectId) {
      setActiveProjectId(null);
      setActiveDoc(createEmptyDesign());
      setActiveCosting(emptyCosting());
      setActiveClient(NO_CLIENT);
      dirtyRef.current = false;
    }
  }

  /** Explicitly save the quote to studio_projects and return to Quotes Created. */
  async function saveActiveQuote() {
    if (!config || savingQuote) return;
    setSavingQuote(true);
    setPdfError(null);
    try {
      await persistActiveQuote();
      setSavedNotice(`"${activeTitle}" saved`);
      setScreenMode("browser");
    } catch (error) {
      setPdfError(error instanceof Error ? error.message : "Could not save quote.");
    } finally {
      setSavingQuote(false);
    }
  }

  /** Save & download the official numbered PDF quotation right from the Quotation screen. */
  async function downloadQuotationPdf() {
    if (!config || downloadingPdf) return;
    setDownloadingPdf(true);
    setPdfError(null);
    try {
      const pid = await persistActiveQuote();
      if (!pid) throw new Error("Save the quote first before downloading the PDF.");
      await issueQuote({
        projectId: pid,
        document: activeDoc,
        costing: activeCosting,
        marginPercent: activeMargin,
        jobTitle: activeTitle,
        clientName: activeClient.name,
        sourceKind: "description",
      });
    } catch (error) {
      setPdfError(error instanceof Error ? error.message : "The quotation PDF could not be generated.");
    } finally {
      setDownloadingPdf(false);
    }
  }

  async function returnToBrowser() {
    if (dirtyRef.current && draftRef.current.hasManual) {
      await persistActiveQuote().catch(() => undefined);
    }
    setPdfError(null);
    setScreenMode("browser");
  }

  async function closeWorkspace() {
    if (dirtyRef.current && draftRef.current.hasManual) {
      await persistActiveQuote().catch(() => undefined);
    }
    onClose();
  }

  function updateActiveItem(patch: Partial<ManualItemConfig>) {
    if (!config || !activeItem) return;
    const next: ManualQuoteConfig = {
      ...config,
      items: config.items.map((item) => (item.id === activeItem.id ? { ...item, ...patch } : item)),
    };
    applyConfig(next);
  }

  function removeItem(id: string) {
    if (!config || config.items.length <= 1) return;
    const remaining = config.items.filter((item) => item.id !== id);
    const nextConfig: ManualQuoteConfig = { ...config, items: remaining };
    setSelectedItemId(remaining[0].id);
    setSlideDir("prev");
    setActiveCard(initialCardForItem(nextConfig, remaining[0], true, hasClient));
    applyConfig(nextConfig);
  }

  function updateConfig(patch: Partial<ManualQuoteConfig>) {
    if (!config) return;
    applyConfig({ ...config, ...patch });
  }

  const jumpToSection = useCallback(
    (section: ChecklistStepId | "review") => {
      if (!activeItem) return;
      if (section === "review") {
        setSlideDir("next");
        setActiveCard("review");
        return;
      }
      const targetCard = firstCardForSection(activeItem, section, isPrimaryItem);
      const targetIdx = deckCards.findIndex((c) => c.id === targetCard);
      const curIdx = effectiveView === "review" ? deckCards.length : deckCards.findIndex((c) => c.id === effectiveView);
      setSlideDir(targetIdx < curIdx ? "prev" : "next");
      setActiveCard(targetCard);
    },
    [activeItem, deckCards, effectiveView, isPrimaryItem],
  );

  const advanceCard = useCallback(
    (opts?: {
      itemPatch?: Partial<ManualItemConfig>;
      configPatch?: Partial<ManualQuoteConfig>;
      jumpAfterSection?: ChecklistStepId;
    }) => {
      if (!config || !activeItem || effectiveView === "review") return;

      let updatedItem: ManualItemConfig = opts?.itemPatch
        ? { ...activeItem, ...opts.itemPatch }
        : { ...activeItem };

      let updatedConfig: ManualQuoteConfig = opts?.configPatch
        ? { ...config, ...opts.configPatch }
        : { ...config };

      const nextCards = deckCardsForItem(updatedItem, isPrimaryItem);
      const curCardIdx = nextCards.findIndex((c) => c.id === effectiveView);
      const curCard = curCardIdx >= 0 ? nextCards[curCardIdx] : deckCards.find((c) => c.id === effectiveView);
      const curSection = curCard?.section;

      let nextCard: ActiveDeckView = "review";
      let completedSection: ChecklistStepId | null = null;

      if (opts?.jumpAfterSection) {
        completedSection = opts.jumpAfterSection;
        const firstAfter = nextCards.find(
          (c, i) => i > Math.max(-1, curCardIdx) && c.section !== opts.jumpAfterSection,
        );
        nextCard = firstAfter ? firstAfter.id : "review";
      } else if (curCardIdx >= 0 && curCardIdx < nextCards.length - 1) {
        const following = nextCards[curCardIdx + 1];
        if (curSection && following.section !== curSection) {
          completedSection = curSection;
        }
        nextCard = following.id;
      } else {
        if (curSection) completedSection = curSection;
        nextCard = "review";
      }

      if (completedSection) {
        if (completedSection === "delivery_labor") {
          updatedConfig = { ...updatedConfig, deliveryConfirmed: true };
        } else {
          const nextAnswered = new Set(updatedItem.answeredSteps);
          nextAnswered.add(completedSection);
          if (updatedItem.backKind !== "metal_perforated") {
            nextAnswered.add("hooks");
          }
          updatedItem = { ...updatedItem, answeredSteps: Array.from(nextAnswered) };
        }
      }

      updatedConfig = {
        ...updatedConfig,
        items: updatedConfig.items.map((item) => (item.id === activeItem.id ? updatedItem : item)),
      };

      applyConfig(updatedConfig);
      setSlideDir("next");
      setActiveCard(nextCard);
    },
    [config, activeItem, effectiveView, deckCards, applyConfig, isPrimaryItem],
  );

  const goBackCard = useCallback(() => {
    if (!config || !activeItem) return;
    if (effectiveView === "review") {
      const last = deckCards[deckCards.length - 1];
      if (last) {
        setSlideDir("prev");
        setActiveCard(last.id);
      }
      return;
    }
    const idx = deckCards.findIndex((c) => c.id === effectiveView);
    if (idx > 0) {
      setSlideDir("prev");
      setActiveCard(deckCards[idx - 1].id);
    }
  }, [config, activeItem, effectiveView, deckCards]);

  // Enter advances on numeric/multi-select cards when ready
  useEffect(() => {
    if (screenMode !== "editor" || !config || !activeItem || effectiveView === "review") return;
    const curDesc = deckCards.find((c) => c.id === effectiveView);
    if (!curDesc?.needsContinue) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Enter" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && target.tagName === "TEXTAREA") return;
      if (cardReady) {
        event.preventDefault();
        advanceCard();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [screenMode, config, activeItem, effectiveView, deckCards, cardReady, advanceCard]);

  function resetActiveQuote() {
    const fresh = createBlankManualQuote("custom");
    setSelectedItemId(fresh.items[0].id);
    setSlideDir("prev");
    setActiveCard(hasClient ? "basics_size" : "basics_client");
    setReferenceImageUrl(null);
    applyConfig(fresh);
  }

  const slideAnimClass = slideDir === "next" ? "animate-deck-next" : "animate-deck-prev";
  const curCardIdx = effectiveView === "review" ? deckCards.length : deckCards.findIndex((c) => c.id === effectiveView);
  const curDescriptor = effectiveView === "review" ? null : deckCards[curCardIdx] ?? null;
  const progressPct =
    deckCards.length > 0 ? Math.round((Math.max(0, curCardIdx) / deckCards.length) * 100) : 0;

  /* --- Full-Page Standalone Manual Quotes Workspace --------------------------------------- */
  return (
    <div className="manual-workspace-canvas flex h-dvh w-full flex-col overflow-hidden bg-sidebar text-ink">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          loadPhotoFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />

      {/* TOP HEADER — Fixed at top across Browser, Editor, and Quotation PDF views */}
      <header className="relative z-20 shrink-0 border-b border-line bg-panel/95 backdrop-blur-xs">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-brand-navy via-accent to-brand-blue"
          aria-hidden="true"
        />
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          {/* Left Navigation */}
          <div className="flex min-w-0 items-center gap-2.5">
            {screenMode === "browser" ? (
              <button
                type="button"
                onClick={() => void closeWorkspace()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-line bg-bg px-3 py-1.5 text-xs font-medium text-ink shadow-soft transition-colors hover:border-line-strong hover:bg-raised"
              >
                <ArrowLeft size={13.5} strokeWidth={2.1} aria-hidden="true" />
                <span>Studio</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void returnToBrowser()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-line bg-bg px-3 py-1.5 text-xs font-medium text-ink shadow-soft transition-colors hover:border-line-strong hover:bg-raised"
              >
                <LayoutGrid size={13.5} strokeWidth={2} aria-hidden="true" />
                <span>All Quotes</span>
              </button>
            )}

            {screenMode === "quotation" ? (
              <button
                type="button"
                onClick={() => {
                  setPdfError(null);
                  setScreenMode("editor");
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-line bg-bg px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:border-line-strong hover:bg-raised hover:text-ink"
              >
                <SlidersHorizontal size={13} strokeWidth={2} aria-hidden="true" />
                <span>Edit Specs</span>
              </button>
            ) : null}

            <div className="hidden h-4 w-px bg-line sm:block" aria-hidden="true" />

            <div className="hidden items-center gap-2 sm:flex">
              <BrandMark size={18} />
              <span className="text-xs font-semibold tracking-tight text-ink">
                {screenMode === "quotation" ? "Quotation" : "Manual Quotes"}
              </span>
            </div>

            {screenMode === "editor" ? <ClientPicker value={activeClient} onChange={handleClientChange} /> : null}
          </div>

          {/* Center: Figma-style Search Bar when on Quotes Browser */}
          {screenMode === "browser" ? (
            <div className="relative hidden max-w-md flex-1 sm:block">
              <Search
                size={14}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search quotes, clients, items, materials…"
                aria-label="Search manual quotes"
                className="field py-1.5 pr-8 pl-9 text-xs"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-subtle hover:bg-raised hover:text-ink"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-line bg-raised px-1.5 py-px font-mono text-[10px] text-subtle">
                  /
                </kbd>
              )}
            </div>
          ) : null}

          {/* Right Controls */}
          <div className="flex shrink-0 items-center gap-2">
            {screenMode === "quotation" ? (
              <>
                <button
                  type="button"
                  disabled={savingQuote || !config}
                  onClick={() => void saveActiveQuote()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line-strong bg-bg px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-raised disabled:opacity-50"
                >
                  <Save size={13.5} aria-hidden="true" />
                  <span>{savingQuote ? "Saving…" : "Save Quote"}</span>
                </button>

                {canReadPrices ? (
                  <button
                    type="button"
                    disabled={downloadingPdf || !config || pricedSections.length === 0}
                    onClick={() => void downloadQuotationPdf()}
                    className="btn btn-primary px-4 py-1.5 text-xs shadow-soft disabled:opacity-50"
                  >
                    {downloadingPdf ? (
                      <BrandMark size={14} spinning />
                    ) : (
                      <Download size={13.5} strokeWidth={2.3} aria-hidden="true" />
                    )}
                    <span>{downloadingPdf ? "Preparing PDF…" : "Download PDF"}</span>
                  </button>
                ) : (
                  <span className="rounded-xl border border-line bg-raised px-3 py-1.5 text-[11px] font-medium text-muted">
                    Prices hidden (Admin / Manager only)
                  </span>
                )}
              </>
            ) : screenMode === "editor" ? (
              <>
                <button
                  type="button"
                  onClick={() => (referenceImageUrl ? setPhotoZoomed(true) : photoInputRef.current?.click())}
                  title="Pin or paste (⌘V) a reference photo"
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    referenceImageUrl
                      ? "border-accent-line bg-accent-soft text-accent"
                      : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
                  }`}
                >
                  <ImagePlus size={13.5} strokeWidth={2} aria-hidden="true" />
                  <span className="hidden lg:inline">{referenceImageUrl ? "Reference Photo" : "Pin Photo"}</span>
                </button>

                {config && preview ? (
                  <div className="hidden items-center gap-2 rounded-xl border border-accent-line/75 bg-accent-soft/50 px-3 py-1.5 text-xs md:inline-flex">
                    <span className="inline-flex items-center gap-1 text-muted">
                      <Layers size={12.5} className="text-accent" aria-hidden="true" />
                      <span className="font-mono font-semibold text-ink">{preview.totalBoardCount}</span>
                    </span>
                    {canReadPrices && totalCents > 0 ? (
                      <>
                        <span className="h-3.5 w-px bg-accent-line" aria-hidden="true" />
                        <span className="font-mono font-bold text-brand-navy tabular-nums">
                          {formatPrice(totalCents, true)}
                        </span>
                      </>
                    ) : null}
                  </div>
                ) : null}

                {config ? (
                  <button
                    type="button"
                    onClick={resetActiveQuote}
                    title="Reset quote specs"
                    aria-label="Reset quote specs"
                    className="flex h-8 w-8 items-center justify-center rounded-xl border border-line bg-bg text-muted transition-colors hover:border-line-strong hover:bg-raised hover:text-ink"
                  >
                    <RotateCcw size={13.5} strokeWidth={2} aria-hidden="true" />
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={startNewCustomQuote}
                  className="btn btn-primary px-3.5 py-1.5 text-xs shadow-soft"
                >
                  <Plus size={13.5} strokeWidth={2.5} aria-hidden="true" />
                  <span>New Quote</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={startNewCustomQuote}
                className="btn btn-primary px-4 py-2 text-xs shadow-soft"
              >
                <Plus size={14} strokeWidth={2.5} aria-hidden="true" />
                <span>New Quote</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Search Bar when in Browser */}
        {screenMode === "browser" ? (
          <div className="border-t border-line/70 px-4 py-2 sm:hidden">
            <div className="relative">
              <Search size={13.5} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search quotes, clients, items…"
                className="field py-1.5 pr-8 pl-8 text-xs"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-subtle"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Clean Section Step Strip when in Editor */}
        {screenMode === "editor" && config && activeItem ? (
          <div className="border-t border-line/70 bg-bg/70 px-4 pt-2 pb-2.5 sm:px-6">
            <div className="mx-auto max-w-3xl space-y-2">
              <div className="flex items-center justify-between gap-1 overflow-x-auto">
                {(() => {
                  const firstPendingIdx = visibleSections.findIndex((s) => !isSectionDone(s, config, activeItem));
                  const allDone = firstPendingIdx === -1;
                  const highestUnlocked = allDone ? visibleSections.length : firstPendingIdx;
                  const activeSection = curDescriptor?.section ?? "review";

                  return (
                    <>
                      {visibleSections.map((sectionId, idx) => {
                        const done = isSectionDone(sectionId, config, activeItem);
                        const isCurrent = activeSection === sectionId;
                        const unlocked = idx <= highestUnlocked || done;
                        return (
                          <button
                            key={sectionId}
                            type="button"
                            disabled={!unlocked}
                            onClick={() => unlocked && jumpToSection(sectionId)}
                            className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed ${
                              isCurrent
                                ? "bg-accent-soft font-semibold text-brand-navy"
                                : done
                                  ? "text-ink hover:bg-raised"
                                  : unlocked
                                    ? "text-muted hover:bg-raised hover:text-ink"
                                    : "text-subtle/55"
                            }`}
                          >
                            {done && !isCurrent ? (
                              <Check size={10.5} strokeWidth={2.8} className="text-success" aria-hidden="true" />
                            ) : !unlocked ? (
                              <Lock size={9.5} strokeWidth={2.2} aria-hidden="true" />
                            ) : (
                              <span className="font-mono text-[10px] opacity-75">{idx + 1}.</span>
                            )}
                            <span>{STEP_META[sectionId].shortTitle}</span>
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        disabled={!allDone}
                        onClick={() => allDone && jumpToSection("review")}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed ${
                          effectiveView === "review"
                            ? "bg-success-soft font-semibold text-success"
                            : allDone
                              ? "text-ink hover:bg-raised"
                              : "text-subtle/55"
                        }`}
                      >
                        {allDone ? <CheckCircle2 size={11} className="text-success" aria-hidden="true" /> : <Lock size={9.5} aria-hidden="true" />}
                        <span>Summary</span>
                      </button>
                    </>
                  );
                })()}
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
                <div
                  style={{ width: `${effectiveView === "review" ? 100 : progressPct}%` }}
                  className={`h-full rounded-full transition-all duration-300 ${
                    effectiveView === "review"
                      ? "bg-success"
                      : "bg-gradient-to-r from-brand-navy to-accent"
                  }`}
                />
              </div>
            </div>
          </div>
        ) : null}
      </header>

      {/* BODY: Quotes Browser | Focused Quote Editor | Built-In Quotation PDF View */}
      {screenMode === "browser" ? (
        <>
          {savedNotice ? (
            <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2">
              <div className="animate-pop inline-flex items-center gap-2 rounded-full border border-success/30 bg-panel px-4 py-2 text-xs font-semibold text-ink shadow-pop">
                <Check size={13.5} strokeWidth={2.6} className="text-success" aria-hidden="true" />
                <span>{savedNotice}</span>
              </div>
            </div>
          ) : null}
          <StandsBrowser
            stands={mergedStands}
            loading={standsLoading}
            activeProjectId={activeProjectId}
            searchQuery={searchQuery}
            priceBook={priceBook}
            onClearSearch={() => setSearchQuery("")}
            onNewStand={startNewCustomQuote}
            onOpenStand={(stand) => void openQuoteFromBrowser(stand, "editor")}
            onOpenStandQuote={(stand) => void openQuoteFromBrowser(stand, "quotation")}
            onDeleteStand={deleteQuoteFromBrowser}
          />
        </>
      ) : quoteLoading || !config || !activeItem || !preview ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <BrandMark size={24} spinning />
          <p className="text-xs font-medium text-muted">Loading quote…</p>
        </div>
      ) : screenMode === "quotation" ? (
        /* BUILT-IN STANDALONE QUOTATION & PDF DOWNLOAD SCREEN */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
          {/* Left Compact Quotation Details Panel */}
          <aside className="shrink-0 overflow-y-auto border-b border-line bg-panel p-5 lg:w-80 lg:border-r lg:border-b-0">
            <div className="space-y-4">
              <div>
                <p className="eyebrow">Quotation Details</p>
                <p className="mt-1 text-xs text-muted">
                  Review client details and terms, then download the ready-to-send PDF.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <span className="mb-1 block text-[11px] font-medium text-muted">Client</span>
                  <div className="rounded-xl border border-line bg-bg px-2 py-1">
                    <ClientPicker value={activeClient} onChange={handleClientChange} />
                  </div>
                </div>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-muted">Quotation Title</span>
                  <input
                    type="text"
                    value={activeCosting.quote.title}
                    onChange={(e) => updateQuoteMeta({ title: e.target.value })}
                    placeholder={config.items[0]?.name || "Custom Stand"}
                    maxLength={140}
                    className="field py-2 text-xs"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-muted">Attention</span>
                  <input
                    type="text"
                    value={activeCosting.quote.attention}
                    onChange={(e) => updateQuoteMeta({ attention: e.target.value })}
                    placeholder="Contact person name"
                    maxLength={120}
                    className="field py-2 text-xs"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">Production Days</span>
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={activeCosting.quote.productionDays}
                      onChange={(e) => {
                        const n = Math.max(1, Math.min(180, Math.round(Number(e.target.value) || 1)));
                        updateQuoteMeta({ productionDays: n });
                      }}
                      className="field py-2 font-mono text-xs"
                    />
                  </label>

                  <div>
                    <span className="mb-1 block text-[11px] font-medium text-muted">VAT</span>
                    <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1">
                      {[11, 0].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => updateQuoteMeta({ vatPercent: v })}
                          className={`rounded-lg py-1 font-mono text-xs font-medium transition-colors ${
                            activeCosting.quote.vatPercent === v
                              ? "bg-accent-soft text-accent"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          {v}%
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {canReadPrices ? (
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">Margin (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      value={activeMargin}
                      onChange={(e) => {
                        const n = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                        setActiveMargin(n);
                        scheduleAutoSave();
                      }}
                      className="field py-2 font-mono text-xs"
                    />
                  </label>
                ) : null}

                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-muted">Notes</span>
                  <textarea
                    rows={3}
                    value={activeCosting.quote.notes}
                    onChange={(e) => updateQuoteMeta({ notes: e.target.value })}
                    placeholder="Optional note printed above terms…"
                    maxLength={1000}
                    className="field py-2 text-xs leading-5"
                  />
                </label>
              </div>

              {canReadPrices ? (
                <div className="space-y-1.5 rounded-2xl border border-line bg-bg p-3.5 text-xs">
                  <div className="flex items-center justify-between text-muted">
                    <span>Subtotal (HTC)</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {formatPrice(totals.sellCents, true)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-muted">
                    <span>VAT ({activeCosting.quote.vatPercent}%)</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {formatPrice(totals.vatCents, true)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between border-t border-line pt-2 text-sm font-semibold text-ink">
                    <span>Grand Total</span>
                    <span className="font-mono tabular-nums">{formatPrice(totals.grandTotalCents, true)}</span>
                  </div>
                </div>
              ) : null}

              {pdfError ? (
                <p className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
                  <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{pdfError}</span>
                </p>
              ) : null}

              {canReadPrices ? (
                <button
                  type="button"
                  disabled={downloadingPdf || pricedSections.length === 0}
                  onClick={() => void downloadQuotationPdf()}
                  className="btn btn-primary w-full justify-center py-2.5 text-xs shadow-soft disabled:opacity-50"
                >
                  {downloadingPdf ? (
                    <BrandMark size={14} spinning />
                  ) : (
                    <Download size={14} strokeWidth={2.3} aria-hidden="true" />
                  )}
                  <span>{downloadingPdf ? "Preparing PDF…" : "Download PDF Quotation"}</span>
                </button>
              ) : null}
            </div>
          </aside>

          {/* Right Live Printable Quotation Sheet */}
          <div className="min-h-0 flex-1 overflow-auto bg-[#e7e5e0] p-5 sm:p-8">
            <QuotePaper
              title={activeTitle}
              clientName={activeClient.name}
              document={activeDoc}
              sections={activeCosting.sections}
              lines={costed.lines}
              quote={activeCosting.quote}
              marginPercent={activeMargin}
            />
          </div>
        </div>
      ) : (
        /* ACTIVE MICRO-STEP SLIDER + CLEAN BOTTOM BAR */
        <>
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 pt-6 pb-10 sm:px-8 sm:pt-8">
            <div className="mx-auto w-full max-w-3xl space-y-6">
              {/* Minimal Item Name / Qty / Multi-Item Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3.5 py-2 shadow-soft">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  {config.items.length > 1
                    ? config.items.map((item, idx) => {
                        const isCur = item.id === activeItem.id;
                        const code = sectionCode(idx);
                        const itemSteps = activeWizardStepsForItem(item).filter((s) => s !== "delivery_labor");
                        const itemComplete = itemSteps.every((s) => item.answeredSteps.includes(s));
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setSelectedItemId(item.id);
                              setSlideDir("next");
                              setActiveCard(initialCardForItem(config, item, idx === 0, hasClient));
                            }}
                            className={`inline-flex max-w-[170px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                              isCur
                                ? "border-accent bg-accent-soft text-accent"
                                : "border-line bg-bg text-muted hover:text-ink"
                            }`}
                          >
                            <span className="font-mono text-[10.5px] font-semibold">{code}</span>
                            <span className="truncate">{item.name}</span>
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${itemComplete ? "bg-accent" : "bg-line-strong"}`} />
                          </button>
                        );
                      })
                    : null}

                  <input
                    key={activeItem.id}
                    type="text"
                    aria-label="Item name"
                    defaultValue={activeItem.name}
                    maxLength={80}
                    onBlur={(event) => {
                      const trimmed = event.currentTarget.value.trim();
                      if (trimmed && trimmed !== activeItem.name) updateActiveItem({ name: trimmed });
                      else event.currentTarget.value = activeItem.name;
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                    }}
                    className="min-w-[140px] flex-1 bg-transparent px-1 py-0.5 text-sm font-semibold text-ink outline-none focus:rounded-md focus:bg-raised/60"
                  />
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <div className="flex items-center gap-1 rounded-lg border border-line bg-bg px-1.5 py-0.5" title="Quantity of identical items">
                    <span className="px-1 text-[10px] font-semibold text-subtle uppercase">Qty</span>
                    <button
                      type="button"
                      disabled={activeItem.quantity <= 1}
                      aria-label="Decrease quantity"
                      onClick={() => updateActiveItem({ quantity: Math.max(1, activeItem.quantity - 1) })}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink disabled:opacity-35"
                    >
                      <Minus size={11.5} strokeWidth={2.4} aria-hidden="true" />
                    </button>
                    <span className="min-w-[1.5rem] text-center font-mono text-xs font-semibold text-ink tabular-nums">
                      {activeItem.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={activeItem.quantity >= 500}
                      aria-label="Increase quantity"
                      onClick={() => updateActiveItem({ quantity: Math.min(500, activeItem.quantity + 1) })}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink disabled:opacity-35"
                    >
                      <Plus size={11.5} strokeWidth={2.4} aria-hidden="true" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={addAnotherCustomItem}
                    className="inline-flex items-center gap-1 rounded-lg border border-dashed border-line-strong bg-bg px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:border-accent-line hover:text-accent"
                  >
                    <Plus size={12} strokeWidth={2.4} aria-hidden="true" />
                    Add item
                  </button>

                  {config.items.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => removeItem(activeItem.id)}
                      aria-label={`Remove ${activeItem.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-bg text-subtle hover:border-danger/30 hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>

              {preview.warnings.length > 0 ? (
                <div className="space-y-1.5">
                  {preview.warnings.map((warning) => (
                    <p
                      key={warning}
                      className="flex items-start gap-2 rounded-xl border border-line bg-raised px-3.5 py-2 text-xs leading-4 text-muted"
                    >
                      <TriangleAlert size={14} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
                      <span>{warning}</span>
                    </p>
                  ))}
                </div>
              ) : null}

              {pdfError ? (
                <p className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2 text-xs text-danger">
                  <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{pdfError}</span>
                </p>
              ) : null}

              {/* ACTIVE SLIDE — Fixed top-anchored question & clean monochrome cards */}
              {effectiveView === "review" ? (
                <section key={`review-${activeItem.id}`} className={`${slideAnimClass} space-y-6`}>
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div className="space-y-1.5">
                      <p className="eyebrow">Summary · Ready to Quote</p>
                      <h2 className="font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                        {activeItem.name}
                      </h2>
                      <p className="text-sm text-muted">
                        Every section is confirmed. Click any card below to edit, save your quote, or open the quotation PDF.
                      </p>
                    </div>

                    {canReadPrices && totalCents > 0 ? (
                      <div className="rounded-2xl border border-accent-line bg-accent-soft/60 px-5 py-3 text-right shadow-soft">
                        <span className="block text-[10.5px] font-semibold tracking-wider text-accent uppercase">
                          Estimated Total
                        </span>
                        <span className="font-mono text-2xl font-bold text-brand-navy tabular-nums">
                          {formatPrice(totalCents, true)}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {visibleSections.map((sectionId, idx) => {
                      const meta = STEP_META[sectionId];
                      const Icon = meta.icon;
                      return (
                        <button
                          key={sectionId}
                          type="button"
                          onClick={() => jumpToSection(sectionId)}
                          className="deck-card group flex flex-col justify-between p-4 text-left"
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-[11px] font-semibold text-muted">
                              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-accent-soft text-accent">
                                <Icon size={12.5} aria-hidden="true" />
                              </span>
                              <span>
                                {idx + 1}. {meta.title}
                              </span>
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-accent opacity-0 transition-opacity group-hover:opacity-100">
                              <Pencil size={10} aria-hidden="true" />
                              Edit
                            </span>
                          </div>
                          <span className="mt-3 block text-xs font-semibold leading-5 text-ink">
                            {summarizeStep(sectionId, activeItem, config, priceBook, isPrimaryItem ? activeClient.name : undefined)}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <CustomPiecesEditor
                    item={activeItem}
                    generatedPieces={generatedPieces}
                    boards={preview.boards}
                    sparse={preview.sparse}
                    priceBook={priceBook}
                    onChange={updateActiveItem}
                  />
                </section>
              ) : curDescriptor ? (
                <section key={`${activeItem.id}-${curDescriptor.id}`} className={`${slideAnimClass} space-y-6`}>
                  <div className="space-y-1.5">
                    <p className="eyebrow">{curDescriptor.eyebrow}</p>
                    <h2 className="font-display text-2xl font-semibold tracking-tight text-ink sm:text-[30px]">
                      {curDescriptor.question}
                    </h2>
                    <p className="text-sm text-muted">{curDescriptor.subtitle}</p>
                  </div>

                  <DeckCardView
                    key={`${activeItem.id}-${curDescriptor.id}`}
                    card={curDescriptor}
                    alreadyAnswered={isSectionDone(curDescriptor.section, config, activeItem)}
                    item={activeItem}
                    config={config}
                    client={activeClient}
                    onClientChange={handleClientChange}
                    priceBook={priceBook}
                    suggestedLabor={preview.suggestedLabor}
                    onItemChange={updateActiveItem}
                    onConfigChange={updateConfig}
                    onAdvance={advanceCard}
                    onReadyChange={handleReadyChange}
                  />
                </section>
              ) : null}
            </div>
          </div>

          {/* CLEAN MINIMAL BOTTOM BAR — No Price Breakdown, opens Quotation right inside Manual Quotes */}
          <footer className="relative z-20 shrink-0 border-t border-line bg-panel px-4 py-3 sm:px-8">
            <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
              {effectiveView === "review" ? (
                <>
                  <button
                    type="button"
                    onClick={goBackCard}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-bg px-4 py-2 text-xs font-semibold text-ink transition-colors hover:border-line-strong hover:bg-raised"
                  >
                    <ArrowLeft size={13.5} aria-hidden="true" />
                    Back
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    {firstPendingOtherItem ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedItemId(firstPendingOtherItem.id);
                          setSlideDir("next");
                          setActiveCard(
                            initialCardForItem(
                              config,
                              firstPendingOtherItem,
                              firstPendingOtherItem.id === config.items[0]?.id,
                              hasClient,
                            ),
                          );
                        }}
                        className="btn btn-primary px-5 py-2.5 text-xs shadow-soft"
                      >
                        <span>Finish {firstPendingOtherItem.name}</span>
                        <ArrowRight size={14} aria-hidden="true" />
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setPdfError(null);
                            setScreenMode("quotation");
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-line-strong bg-bg px-4 py-2.5 text-xs font-semibold text-ink transition-colors hover:bg-raised"
                        >
                          <FileText size={14} aria-hidden="true" />
                          <span>Open Quotation</span>
                        </button>
                        <button
                          type="button"
                          disabled={savingQuote}
                          onClick={() => void saveActiveQuote()}
                          className="btn btn-primary px-5 py-2.5 text-xs shadow-soft disabled:opacity-60"
                        >
                          <Save size={14} aria-hidden="true" />
                          <span>{savingQuote ? "Saving…" : "Save Quote"}</span>
                        </button>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={curCardIdx <= 0}
                    onClick={goBackCard}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-bg px-4 py-2 text-xs font-semibold text-ink transition-colors hover:border-line-strong hover:bg-raised disabled:opacity-35"
                  >
                    <ArrowLeft size={13.5} aria-hidden="true" />
                    Previous
                  </button>

                  <span className="hidden text-xs text-muted sm:inline">
                    {curDescriptor?.needsContinue
                      ? !cardReady && cardHint
                        ? cardHint
                        : "Press Enter or click Continue"
                      : "Tap any option to move forward"}
                  </span>

                  {curDescriptor?.needsContinue || (curDescriptor && isSectionDone(curDescriptor.section, config, activeItem)) ? (
                    <button
                      type="button"
                      disabled={curDescriptor.needsContinue && !cardReady}
                      onClick={() => advanceCard()}
                      className="btn btn-primary px-5 py-2 text-xs shadow-soft disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <span>Continue</span>
                      <ArrowRight size={13.5} aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="w-[96px]" aria-hidden="true" />
                  )}
                </>
              )}
            </div>
          </footer>
        </>
      )}

      {/* Optional Floating Reference Photo PiP */}
      {screenMode === "editor" && referenceImageUrl ? (
        <div className="fixed bottom-18 left-4 z-50 hidden overflow-hidden rounded-2xl border border-line bg-panel shadow-pop lg:block">
          <div className="flex items-center justify-between gap-2 border-b border-line/70 px-2.5 py-1.5">
            <span className="text-[10.5px] font-medium text-muted">Reference</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPhotoZoomed(true)}
                aria-label="Zoom reference photo"
                className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-raised hover:text-ink"
              >
                <Maximize2 size={11} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setReferenceImageUrl(null)}
                aria-label="Close reference photo"
                className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-danger-soft hover:text-danger"
              >
                <X size={11.5} aria-hidden="true" />
              </button>
            </div>
          </div>
          <button type="button" onClick={() => setPhotoZoomed(true)} className="block p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={referenceImageUrl}
              alt="Pinned reference"
              className="h-28 w-40 rounded-lg object-contain"
            />
          </button>
        </div>
      ) : null}

      {/* Fullscreen Zoom Lightbox */}
      {photoZoomed && referenceImageUrl ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Zoomed reference photo"
          onClick={() => setPhotoZoomed(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xs"
        >
          <div className="relative max-h-[90vh] max-w-[90vw]" onClick={(e) => e.stopPropagation()}>
            <div className="absolute -top-11 right-0 flex items-center gap-2">
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-medium text-ink shadow-soft hover:bg-raised"
              >
                Replace photo
              </button>
              <button
                type="button"
                onClick={() => {
                  setReferenceImageUrl(null);
                  setPhotoZoomed(false);
                }}
                className="rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-medium text-danger shadow-soft hover:bg-danger-soft"
              >
                Remove
              </button>
              <button
                type="button"
                onClick={() => setPhotoZoomed(false)}
                aria-label="Close lightbox"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-panel text-ink shadow-soft hover:bg-raised"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={referenceImageUrl}
              alt="Zoomed reference"
              className="max-h-[82vh] max-w-[85vw] rounded-2xl border border-line bg-panel object-contain shadow-pop"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
