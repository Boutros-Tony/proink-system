"use client";

import {
  ArrowUpRight,
  BookOpen,
  Boxes,
  Check,
  CornerDownLeft,
  ExternalLink,
  FileText,
  MessageSquare,
  MessageSquarePlus,
  Search,
  Users,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { BrandMark } from "@/components/workspace/brand";
import type { ChatClient } from "@/components/workspace/client-picker";
import type { StudioModalId } from "@/components/workspace/studio-modal";
import { formatPrice } from "@/lib/studio/permissions";
import { useCanReadPrices } from "@/lib/studio/use-access";
import {
  formatRelativeDate,
  highlightSegments,
  resolveQuotationPdfUrl,
  searchStudio,
  shouldShowSnippet,
  type ChatSearchHit,
  type MaterialSearchHit,
  type QuotationSearchHit,
  type SearchHit,
  type SearchScope,
} from "@/lib/studio/search";

type TabDef = { id: SearchScope; label: string };

const ALL_TABS: TabDef[] = [
  { id: "all", label: "All" },
  { id: "chats", label: "Chats" },
  { id: "clients", label: "Clients" },
  { id: "quotations", label: "Quotations" },
  { id: "materials", label: "Price book" },
];

const CLIENT_TABS: TabDef[] = [
  { id: "all", label: "All" },
  { id: "chats", label: "Chats" },
  { id: "quotations", label: "Quotations" },
];

const SECTION_LABEL: Record<SearchHit["kind"], string> = {
  client: "Clients",
  chat: "Chats",
  quotation: "Quotations",
  material: "Price book",
};

type ActionItem = {
  kind: "action";
  id: string;
  label: string;
  detail?: string;
  icon: "new-chat" | "price-book" | "clients";
  run: () => void;
};

type ListEntry = SearchHit | ActionItem;

type SectionGroup = {
  key: string;
  label: string;
  items: ListEntry[];
};

export type SearchDialogRecentThread = {
  id: string;
  projectId: string;
  title: string;
  clientName: string;
};

type ClientScope = { id: string; name: string };

function HighlightText({ text, query }: { text: string; query: string }) {
  const segments = useMemo(() => highlightSegments(text, query), [text, query]);
  if (segments.length === 0) return null;
  return (
    <>
      {segments.map((segment, index) =>
        segment.match ? (
          <mark
            key={index}
            className="rounded-[3px] bg-accent-soft px-0.5 font-semibold text-accent"
          >
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

function statusTone(status: string): string {
  switch (status) {
    case "won":
      return "bg-success-soft text-success";
    case "sent":
      return "bg-accent-soft text-accent";
    case "lost":
    case "cancelled":
      return "bg-danger-soft text-danger";
    default:
      return "bg-raised text-muted";
  }
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="inline-flex min-w-[18px] items-center justify-center rounded border border-line bg-raised px-1 py-px font-mono text-[10px] leading-tight text-muted">
      {children}
    </kbd>
  );
}

function initialRecentHits(recentThreads: SearchDialogRecentThread[]): ChatSearchHit[] {
  return recentThreads.slice(0, 8).map((thread, index) => ({
    kind: "chat",
    id: thread.id,
    title: thread.title || "New chat",
    clientName: thread.clientName,
    snippet: "",
    projectId: thread.projectId,
    mode: "quote",
    messageCount: 1,
    updatedAt: "",
    rank: 1 - index * 0.01,
  }));
}

export function SearchDialog({
  recentThreads,
  activeChatId,
  onClose,
  onOpenChat,
  onOpenQuotation,
  onNewChat,
  onOpenModal,
}: {
  recentThreads: SearchDialogRecentThread[];
  activeChatId: string;
  onClose: () => void;
  onOpenChat: (chatId: string) => void;
  onOpenQuotation: (chatId: string) => void;
  onNewChat: (client?: ChatClient) => void;
  onOpenModal?: (modal: StudioModalId) => void;
}) {
  const router = useRouter();
  const canReadPrices = useCanReadPrices();
  const openSection = useCallback(
    (modal: StudioModalId, fallbackHref: string) => {
      onClose();
      if (onOpenModal) onOpenModal(modal);
      else router.push(fallbackHref);
    },
    [onClose, onOpenModal, router],
  );
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [clientFilter, setClientFilter] = useState<ClientScope | null>(null);
  const [hits, setHits] = useState<SearchHit[]>(() => initialRecentHits(recentThreads));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openingPdfId, setOpeningPdfId] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const cacheRef = useRef<Map<string, SearchHit[]>>(new Map());
  const seqRef = useRef(0);
  const firstFetchRef = useRef(true);

  const tabs = clientFilter ? CLIENT_TABS : ALL_TABS;
  const trimmedQuery = query.trim();

  // Fetch from Supabase RPC with instant cache hits and short debounce while typing.
  useEffect(() => {
    const clientName = clientFilter?.name ?? null;
    const cacheKey = `${scope}::${clientName ?? ""}::${trimmedQuery.toLowerCase()}`;
    const cached = cacheRef.current.get(cacheKey);
    const seq = ++seqRef.current;

    if (cached) {
      const id = window.setTimeout(() => {
        if (seq !== seqRef.current) return;
        setHits(cached);
        setLoading(false);
        setError(null);
        setActiveIndex(0);
      }, 0);
      return () => window.clearTimeout(id);
    }

    const delay = firstFetchRef.current || trimmedQuery === "" ? 0 : 120;
    firstFetchRef.current = false;

    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      void searchStudio({
        query: trimmedQuery,
        scope,
        client: clientName,
        limit: scope === "all" ? 28 : 30,
      })
        .then((next) => {
          if (seq !== seqRef.current) return;
          cacheRef.current.set(cacheKey, next);
          setHits(next);
          setActiveIndex(0);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (seq !== seqRef.current) return;
          setError(err instanceof Error ? err.message : "Search failed.");
          setLoading(false);
        });
    }, delay);

    return () => window.clearTimeout(timer);
  }, [trimmedQuery, scope, clientFilter]);

  const actions = useMemo<ActionItem[]>(() => {
    const items: ActionItem[] = [];
    if (clientFilter) {
      items.push({
        kind: "action",
        id: `action:new-chat:${clientFilter.id}`,
        label: `New chat for ${clientFilter.name}`,
        icon: "new-chat",
        run: () => {
          onNewChat({ id: clientFilter.id, name: clientFilter.name });
          onClose();
        },
      });
      items.push({
        kind: "action",
        id: "action:open-clients",
        label: "Open Clients",
        icon: "clients",
        run: () => openSection("clients", "/settings/clients"),
      });
      return items;
    }

    if (scope === "all" || scope === "chats") {
      items.push({
        kind: "action",
        id: "action:new-chat",
        label: "New chat",
        icon: "new-chat",
        run: () => {
          onNewChat();
          onClose();
        },
      });
    }
    if ((scope === "all" && trimmedQuery === "") || scope === "materials") {
      items.push({
        kind: "action",
        id: "action:price-book",
        label: canReadPrices ? "Open Price book" : "Open Materials & rules",
        detail: "Boards, items & rules",
        icon: "price-book",
        run: () => openSection("materials", "/settings/materials"),
      });
    }
    if ((scope === "all" && trimmedQuery === "") || scope === "clients") {
      items.push({
        kind: "action",
        id: "action:clients",
        label: "Manage Clients",
        detail: "Contacts & locations",
        icon: "clients",
        run: () => openSection("clients", "/settings/clients"),
      });
    }
    return items;
  }, [clientFilter, scope, trimmedQuery, onNewChat, onClose, openSection, canReadPrices]);

  const sections = useMemo<SectionGroup[]>(() => {
    const groups: SectionGroup[] = [];

    if (scope === "all") {
      if (trimmedQuery === "" && !clientFilter) {
        const chats = hits.filter((hit) => hit.kind === "chat");
        const quotes = hits.filter((hit) => hit.kind === "quotation");
        if (chats.length > 0) groups.push({ key: "recents", label: "Recents", items: chats });
        if (quotes.length > 0) groups.push({ key: "quotations", label: "Recent quotations", items: quotes });
      } else {
        // Group hits by kind, ordered by each category's strongest match rank.
        const byKind = new Map<SearchHit["kind"], { maxRank: number; items: SearchHit[] }>();
        for (const hit of hits) {
          const bucket = byKind.get(hit.kind);
          if (bucket) {
            bucket.items.push(hit);
            if (hit.rank > bucket.maxRank) bucket.maxRank = hit.rank;
          } else {
            byKind.set(hit.kind, { maxRank: hit.rank, items: [hit] });
          }
        }
        const sortedKinds = [...byKind.entries()].sort((a, b) => b[1].maxRank - a[1].maxRank);
        for (const [kind, bucket] of sortedKinds) {
          groups.push({ key: kind, label: SECTION_LABEL[kind], items: bucket.items });
        }
      }
    } else if (hits.length > 0) {
      const label =
        trimmedQuery === "" && scope === "chats"
          ? clientFilter
            ? `Chats for ${clientFilter.name}`
            : "Recent chats"
          : scope === "chats"
            ? "Chats"
            : scope === "clients"
              ? "Clients"
              : scope === "quotations"
                ? "Quotations"
                : "Price book";
      groups.push({ key: scope, label, items: hits });
    }

    if (actions.length > 0) {
      groups.push({ key: "actions", label: "Actions", items: actions });
    }

    return groups;
  }, [hits, scope, trimmedQuery, clientFilter, actions]);

  const flatItems = useMemo<ListEntry[]>(() => sections.flatMap((section) => section.items), [sections]);
  const safeActiveIndex = flatItems.length === 0 ? -1 : Math.min(activeIndex, flatItems.length - 1);
  const activeEntry = safeActiveIndex >= 0 ? flatItems[safeActiveIndex] : null;

  // Keep keyboard-selected row visible inside the scroll container.
  useEffect(() => {
    if (safeActiveIndex < 0) return;
    const container = listRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(`[data-search-index="${safeActiveIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [safeActiveIndex]);

  const openPdf = useCallback(async (hit: QuotationSearchHit) => {
    if (!hit.pdfPath) return;
    setOpeningPdfId(hit.id);
    try {
      const url = await resolveQuotationPdfUrl(hit.pdfPath);
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    } finally {
      setOpeningPdfId(null);
    }
  }, []);

  const copyMaterial = useCallback(async (hit: MaterialSearchHit) => {
    const line = `${hit.title} — ${formatPrice(hit.priceCents, canReadPrices)}${hit.unit ? ` / ${hit.unit}` : ""}`;
    try {
      await navigator.clipboard.writeText(line);
      setCopiedId(hit.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === hit.id ? null : current));
      }, 1400);
    } catch {
      // Clipboard may be blocked; fall back to opening the price book.
      openSection("materials", "/settings/materials");
    }
  }, [openSection, canReadPrices]);

  const activateEntry = useCallback(
    (entry: ListEntry) => {
      if (entry.kind === "action") {
        entry.run();
        return;
      }
      if (entry.kind === "chat") {
        onOpenChat(entry.id);
        onClose();
        return;
      }
      if (entry.kind === "client") {
        setClientFilter({ id: entry.id, name: entry.name });
        setScope("all");
        setQuery("");
        setActiveIndex(0);
        requestAnimationFrame(() => inputRef.current?.focus());
        return;
      }
      if (entry.kind === "quotation") {
        if (entry.chatId) {
          onOpenQuotation(entry.chatId);
          onClose();
        } else if (entry.pdfPath) {
          void openPdf(entry);
        }
        return;
      }
      if (entry.kind === "material") {
        void copyMaterial(entry);
      }
    },
    [onOpenChat, onOpenQuotation, onClose, openPdf, copyMaterial],
  );

  function cycleTab(step: 1 | -1) {
    const idx = tabs.findIndex((tab) => tab.id === scope);
    const nextIdx = (idx + step + tabs.length) % tabs.length;
    setScope(tabs[nextIdx].id);
    setActiveIndex(0);
  }

  function onInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (flatItems.length > 0) setActiveIndex((current) => (current + 1) % flatItems.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (flatItems.length > 0) setActiveIndex((current) => (current - 1 + flatItems.length) % flatItems.length);
      return;
    }
    if (event.key === "Enter") {
      if (activeEntry) {
        event.preventDefault();
        activateEntry(activeEntry);
      }
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      cycleTab(event.shiftKey ? -1 : 1);
      return;
    }
    if (query === "" && event.key === "ArrowRight") {
      event.preventDefault();
      cycleTab(1);
      return;
    }
    if (query === "" && event.key === "ArrowLeft") {
      event.preventDefault();
      cycleTab(-1);
      return;
    }
    if (event.key === "Backspace" && query === "" && clientFilter) {
      event.preventDefault();
      setClientFilter(null);
      setScope("all");
      setActiveIndex(0);
    }
  }

  const primaryActionHint = !activeEntry
    ? "Open"
    : activeEntry.kind === "client"
      ? "View client"
      : activeEntry.kind === "material"
        ? "Copy price"
        : activeEntry.kind === "quotation"
          ? activeEntry.chatId
            ? "Open quotation"
            : "Open PDF"
          : activeEntry.kind === "chat"
            ? "Open chat"
            : "Run";

  let rowCursor = 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search studio"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[min(12vh,96px)] pb-6 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="animate-pop flex max-h-[min(560px,78dvh)] w-full max-w-[610px] flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-pop">
        {/* Top search input row */}
        <div className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
          <Search size={16} strokeWidth={2} aria-hidden="true" className="shrink-0 text-subtle" />

          {clientFilter ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-accent-line bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">
              <Users size={11.5} strokeWidth={2.2} aria-hidden="true" />
              <span className="max-w-[140px] truncate">{clientFilter.name}</span>
              <button
                type="button"
                onClick={() => {
                  setClientFilter(null);
                  setScope("all");
                  inputRef.current?.focus();
                }}
                aria-label={`Remove ${clientFilter.name} filter`}
                className="ml-0.5 rounded p-0.5 transition-colors hover:bg-accent/15"
              >
                <X size={11} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </span>
          ) : null}

          <input
            ref={inputRef}
            autoFocus
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder={
              clientFilter
                ? `Search ${clientFilter.name}'s chats & quotations…`
                : "Search chats, clients, quotations, or price book…"
            }
            aria-label="Search studio"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-subtle focus-visible:outline-none"
          />

          {loading ? (
            <BrandMark size={15} spinning label="Searching" />
          ) : query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              title="Clear"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-subtle transition-colors hover:bg-raised hover:text-ink"
            >
              <X size={13} strokeWidth={2.2} aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            title="Close (Esc)"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
          >
            <X size={15} strokeWidth={2.1} aria-hidden="true" />
          </button>
        </div>

        {/* Category filter tabs (Claude-inspired pill strip) */}
        <div
          role="tablist"
          aria-label="Filter search results"
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-3.5 pb-2.5"
        >
          {tabs.map((tab) => {
            const selected = scope === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setScope(tab.id);
                  setActiveIndex(0);
                  inputRef.current?.focus();
                }}
                className={`shrink-0 rounded-lg px-2.5 py-1 text-[12.5px] font-medium transition-colors ${
                  selected
                    ? "bg-raised text-ink shadow-[inset_0_0_0_1px_var(--line)]"
                    : "text-muted hover:bg-raised/60 hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Results body */}
        <div ref={listRef} className="min-h-[260px] flex-1 overflow-y-auto overscroll-contain px-2.5 py-2">
          {error ? (
            <div className="px-3 py-8 text-center text-xs text-danger">{error}</div>
          ) : hits.length === 0 && !loading ? (
            <div className="px-3 py-7 text-center">
              <p className="text-sm font-medium text-ink">
                {trimmedQuery
                  ? `No matches for "${trimmedQuery}"`
                  : clientFilter
                    ? `No chats or quotations yet for ${clientFilter.name}`
                    : scope === "quotations"
                      ? "No issued quotations yet"
                      : scope === "clients"
                        ? "No clients yet"
                        : "Nothing here yet"}
              </p>
              <p className="mt-1 text-xs text-muted">
                {trimmedQuery
                  ? "Try a shorter word, a PI ref number, a client name, or switch tabs."
                  : scope === "quotations"
                    ? "Download a quotation PDF from any chat and it will appear here."
                    : "Start a new chat or switch to another tab above."}
              </p>
            </div>
          ) : null}

          {sections.map((section) => (
            <div key={section.key} className="mb-1.5 last:mb-0">
              <p className="px-2.5 pt-2 pb-1 text-[11.5px] font-medium text-subtle">{section.label}</p>
              <ul role="listbox" aria-label={section.label} className="space-y-0.5">
                {section.items.map((entry) => {
                  const index = rowCursor++;
                  const active = index === safeActiveIndex;

                  if (entry.kind === "chat") {
                    const showSnippet = shouldShowSnippet(entry.title, entry.snippet, trimmedQuery);
                    const isCurrent = entry.id === activeChatId;
                    return (
                      <li key={`chat:${entry.id}`} role="option" aria-selected={active}>
                        <button
                          type="button"
                          data-search-index={index}
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={() => activateEntry(entry)}
                          className={`group flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                            active ? "bg-raised text-ink" : "text-ink/90 hover:bg-raised/60"
                          }`}
                        >
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-muted" aria-hidden="true">
                            <MessageSquare size={15} strokeWidth={1.85} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 truncate text-[13.5px] leading-5 font-medium">
                                <HighlightText text={entry.title} query={trimmedQuery} />
                              </span>
                              {entry.clientName ? (
                                <span className="shrink-0 rounded-md bg-sidebar-raised px-1.5 py-0.5 text-[10.5px] font-medium text-muted">
                                  <HighlightText text={entry.clientName} query={trimmedQuery} />
                                </span>
                              ) : null}
                              {isCurrent ? (
                                <span className="shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                                  Current
                                </span>
                              ) : null}
                            </span>
                            {showSnippet ? (
                              <span className="mt-0.5 block truncate text-[12px] leading-4 text-muted">
                                <HighlightText text={entry.snippet} query={trimmedQuery} />
                              </span>
                            ) : null}
                          </span>
                          <span className="mt-0.5 flex shrink-0 items-center gap-1.5">
                            {entry.updatedAt ? (
                              <span className="text-[11px] tabular-nums text-subtle">
                                {formatRelativeDate(entry.updatedAt)}
                              </span>
                            ) : null}
                            {active ? (
                              <CornerDownLeft size={13} strokeWidth={2} aria-hidden="true" className="text-muted" />
                            ) : null}
                          </span>
                        </button>
                      </li>
                    );
                  }

                  if (entry.kind === "client") {
                    return (
                      <li key={`client:${entry.id}`} role="option" aria-selected={active}>
                        <div
                          data-search-index={index}
                          onMouseEnter={() => setActiveIndex(index)}
                          className={`group flex w-full items-center gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                            active ? "bg-raised text-ink" : "text-ink/90 hover:bg-raised/60"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => activateEntry(entry)}
                            className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                          >
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-muted" aria-hidden="true">
                              <Users size={15} strokeWidth={1.85} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-2">
                                <span className="truncate text-[13.5px] leading-5 font-medium">
                                  <HighlightText text={entry.name} query={trimmedQuery} />
                                </span>
                                {entry.subtitle ? (
                                  <span className="shrink-0 text-[11.5px] text-subtle">{entry.subtitle}</span>
                                ) : null}
                              </span>
                              {entry.snippet ? (
                                <span className="mt-0.5 block truncate text-[12px] leading-4 text-muted">
                                  <HighlightText text={entry.snippet} query={trimmedQuery} />
                                </span>
                              ) : null}
                            </span>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onNewChat({ id: entry.id, name: entry.name });
                                onClose();
                              }}
                              title={`New chat for ${entry.name}`}
                              aria-label={`New chat for ${entry.name}`}
                              className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-panel hover:text-ink ${
                                active ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                              }`}
                            >
                              <MessageSquarePlus size={12.5} strokeWidth={2} aria-hidden="true" />
                              <span>New chat</span>
                            </button>
                            {active ? (
                              <CornerDownLeft size={13} strokeWidth={2} aria-hidden="true" className="text-muted" />
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  }

                  if (entry.kind === "quotation") {
                    const openingPdf = openingPdfId === entry.id;
                    return (
                      <li key={`quote:${entry.id}`} role="option" aria-selected={active}>
                        <div
                          data-search-index={index}
                          onMouseEnter={() => setActiveIndex(index)}
                          className={`group flex w-full items-center gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                            active ? "bg-raised text-ink" : "text-ink/90 hover:bg-raised/60"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => activateEntry(entry)}
                            className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                          >
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-muted" aria-hidden="true">
                              <FileText size={15} strokeWidth={1.85} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-2">
                                <span className="min-w-0 truncate text-[13.5px] leading-5 font-medium">
                                  <HighlightText text={entry.title} query={trimmedQuery} />
                                </span>
                                <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold capitalize ${statusTone(entry.status)}`}>
                                  {entry.status}
                                </span>
                              </span>
                              <span className="mt-0.5 flex items-center gap-2 text-[12px] leading-4 text-muted">
                                {entry.clientName ? (
                                  <span className="truncate">
                                    <HighlightText text={entry.clientName} query={trimmedQuery} />
                                  </span>
                                ) : null}
                                {entry.clientName && entry.snippet ? <span aria-hidden="true">·</span> : null}
                                {entry.snippet ? (
                                  <span className="min-w-0 truncate">
                                    <HighlightText text={entry.snippet} query={trimmedQuery} />
                                  </span>
                                ) : null}
                              </span>
                            </span>
                          </button>

                          <div className="flex shrink-0 items-center gap-2">
                            {canReadPrices ? (
                              entry.grandTotalCents !== null && entry.grandTotalCents > 0 ? (
                                <span className="font-mono text-[12px] font-medium tabular-nums text-ink">
                                  {formatPrice(entry.grandTotalCents, canReadPrices)}
                                </span>
                              ) : null
                            ) : (
                              <span className="font-mono text-[12px] font-medium tabular-nums text-muted">—</span>
                            )}
                            {canReadPrices && entry.pdfPath ? (
                              <button
                                type="button"
                                disabled={openingPdf}
                                onClick={() => void openPdf(entry)}
                                title="Open quotation PDF"
                                aria-label={`Open PDF for ${entry.ref}`}
                                className="flex items-center gap-1 rounded-md border border-line bg-panel px-1.5 py-0.5 text-[10.5px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"
                              >
                                {openingPdf ? (
                                  <BrandMark size={12} spinning />
                                ) : (
                                  <ExternalLink size={11} strokeWidth={2} aria-hidden="true" />
                                )}
                                PDF
                              </button>
                            ) : null}
                            {active ? (
                              <CornerDownLeft size={13} strokeWidth={2} aria-hidden="true" className="text-muted" />
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  }

                  if (entry.kind === "material") {
                    const isCopied = copiedId === entry.id;
                    return (
                      <li key={`mat:${entry.id}`} role="option" aria-selected={active}>
                        <div
                          data-search-index={index}
                          onMouseEnter={() => setActiveIndex(index)}
                          className={`group flex w-full items-center gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                            active ? "bg-raised text-ink" : "text-ink/90 hover:bg-raised/60"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => activateEntry(entry)}
                            className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                          >
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-muted" aria-hidden="true">
                              <Boxes size={15} strokeWidth={1.85} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13.5px] leading-5 font-medium">
                                <HighlightText text={entry.title} query={trimmedQuery} />
                              </span>
                              {entry.subtitle ? (
                                <span className="mt-0.5 block truncate text-[11.5px] leading-4 text-muted">
                                  {entry.subtitle}
                                </span>
                              ) : null}
                            </span>
                          </button>

                          <div className="flex shrink-0 items-center gap-2">
                            {isCopied ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-success-soft px-1.5 py-0.5 text-[11px] font-medium text-success">
                                <Check size={11} strokeWidth={2.5} aria-hidden="true" />
                                Copied
                              </span>
                            ) : (
                              <span className="font-mono text-[12px] font-medium tabular-nums text-ink">
                                {formatPrice(entry.priceCents, canReadPrices)}
                                {entry.unit ? <span className="font-sans text-[11px] font-normal text-subtle"> /{entry.unit}</span> : null}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => openSection("materials", "/settings/materials")}
                              title="Open in Price book"
                              aria-label={`Open ${entry.title} in Price book`}
                              className={`flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-panel hover:text-ink ${
                                active ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                              }`}
                            >
                              <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  }

                  // Action row
                  const ActionIcon =
                    entry.icon === "new-chat"
                      ? MessageSquarePlus
                      : entry.icon === "price-book"
                        ? BookOpen
                        : Users;
                  return (
                    <li key={entry.id} role="option" aria-selected={active}>
                      <button
                        type="button"
                        data-search-index={index}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => activateEntry(entry)}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                          active ? "bg-raised text-ink" : "text-ink/85 hover:bg-raised/60"
                        }`}
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-muted" aria-hidden="true">
                          <ActionIcon size={15} strokeWidth={1.85} />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{entry.label}</span>
                        {entry.detail ? <span className="shrink-0 text-[11.5px] text-subtle">{entry.detail}</span> : null}
                        {active ? (
                          <CornerDownLeft size={13} strokeWidth={2} aria-hidden="true" className="shrink-0 text-muted" />
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom keyboard shortcut footer (Claude-inspired) */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-line bg-panel px-4 py-2 text-[11px] text-subtle">
          <div className="flex items-center gap-3.5">
            <span className="inline-flex items-center gap-1.5">
              Close <Kbd>Esc</Kbd>
            </span>
            <span className="inline-flex items-center gap-1">
              Change type <Kbd>←</Kbd>
              <Kbd>→</Kbd>
            </span>
            <span className="hidden items-center gap-1 sm:inline-flex">
              Navigate <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <span>{primaryActionHint}</span>
            <Kbd>↵</Kbd>
          </div>
        </footer>
      </div>
    </div>
  );
}
