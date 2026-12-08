"use client";

import {
  Archive,
  BookOpen,
  Check,
  CheckCheck,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { BrandMark } from "@/components/workspace/brand";
import { notifyUsageChanged } from "@/lib/studio/ai-spend";
import type { LessonCategory, LessonScope, LessonStatus, StudioLesson } from "@/lib/studio/memory";

type ClientOption = { id: string; name: string };

type ScanStats = {
  totalChats: number;
  candidateChats: number;
  unlearnedCandidates: number;
  modelReady: boolean;
  modelLabel?: string | null;
};

const CATEGORY_LABELS: Record<LessonCategory, string> = {
  general: "General",
  pricing: "Pricing",
  cut_list: "Cut List",
  assembly: "Assembly 3D",
  check: "Production Check",
  client: "Client preference",
};

const SOURCE_LABELS: Record<StudioLesson["source"], string> = {
  manual: "Manual",
  chat_tool: "Saved in chat",
  auto_extract: "Auto-detected",
  backfill: "Old chat scan",
};

export function LessonsSettings({ embedded = false }: { embedded?: boolean }) {
  const [lessons, setLessons] = useState<StudioLesson[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<LessonStatus>("active");
  const [scopeFilter, setScopeFilter] = useState<"all" | LessonScope>("all");
  const [query, setQuery] = useState("");

  // New lesson form
  const [showAdd, setShowAdd] = useState(false);
  const [newScope, setNewScope] = useState<LessonScope>("shop");
  const [newClientId, setNewClientId] = useState("");
  const [newCategory, setNewCategory] = useState<LessonCategory>("pricing");
  const [newMistake, setNewMistake] = useState("");
  const [newRule, setNewRule] = useState("");
  const [savingNew, setSavingNew] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editRule, setEditRule] = useState("");
  const [editMistake, setEditMistake] = useState("");
  const [editCategory, setEditCategory] = useState<LessonCategory>("general");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Backfill scanner state
  const [scanStats, setScanStats] = useState<ScanStats | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scannedIds, setScannedIds] = useState<string[]>([]);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  const fetchLessonsData = useCallback(async () => {
    const [lessonsRes, statsRes] = await Promise.all([
      fetch("/api/lessons"),
      fetch("/api/lessons/scan"),
    ]);
    if (!lessonsRes.ok) {
      const body = (await lessonsRes.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error ?? "Could not load learned lessons.");
    }
    const data = (await lessonsRes.json()) as { lessons?: StudioLesson[]; clients?: ClientOption[] };
    const stats = statsRes.ok ? ((await statsRes.json()) as ScanStats) : null;
    return { lessons: data.lessons ?? [], clients: data.clients ?? [], stats };
  }, []);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const result = await fetchLessonsData();
      setLessons(result.lessons);
      setClients(result.clients);
      if (result.stats) setScanStats(result.stats);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load learned lessons.");
    } finally {
      setLoading(false);
    }
  }, [fetchLessonsData]);

  useEffect(() => {
    let active = true;
    void fetchLessonsData()
      .then((result) => {
        if (!active) return;
        setLessons(result.lessons);
        setClients(result.clients);
        if (result.stats) setScanStats(result.stats);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load learned lessons.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchLessonsData]);

  const counts = useMemo(() => {
    let active = 0;
    let draft = 0;
    let archived = 0;
    for (const item of lessons) {
      if (item.status === "active") active += 1;
      else if (item.status === "draft") draft += 1;
      else archived += 1;
    }
    return { active, draft, archived };
  }, [lessons]);

  const drafts = useMemo(() => lessons.filter((item) => item.status === "draft"), [lessons]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return lessons.filter((item) => {
      if (item.status !== tab) return false;
      if (scopeFilter !== "all" && item.scope !== scopeFilter) return false;
      if (!q) return true;
      return (
        item.rule.toLowerCase().includes(q) ||
        item.mistake.toLowerCase().includes(q) ||
        item.clientName.toLowerCase().includes(q) ||
        CATEGORY_LABELS[item.category].toLowerCase().includes(q)
      );
    });
  }, [lessons, tab, scopeFilter, query]);

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    if (!newRule.trim() || savingNew) return;
    setSavingNew(true);
    setError(null);
    try {
      const chosenClient = clients.find((c) => c.id === newClientId);
      const res = await fetch("/api/lessons", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope: newScope,
          category: newScope === "client" ? "client" : newCategory,
          clientId: newScope === "client" ? (chosenClient?.id ?? null) : null,
          clientName: newScope === "client" ? (chosenClient?.name ?? "") : "",
          mistake: newMistake.trim(),
          rule: newRule.trim(),
          status: "active",
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string; lesson?: StudioLesson } | null;
      if (!res.ok) throw new Error(body?.error ?? "Could not save lesson.");
      setNewRule("");
      setNewMistake("");
      setShowAdd(false);
      setTab("active");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save lesson.");
    } finally {
      setSavingNew(false);
    }
  }

  async function updateLesson(id: string, patch: Partial<{ status: LessonStatus; rule: string; mistake: string; category: LessonCategory }>) {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch("/api/lessons", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not update lesson.");
      }
      setLessons((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                ...(patch.status ? { status: patch.status } : {}),
                ...(patch.rule !== undefined ? { rule: patch.rule } : {}),
                ...(patch.mistake !== undefined ? { mistake: patch.mistake } : {}),
                ...(patch.category ? { category: patch.category } : {}),
              }
            : item,
        ),
      );
      if (editingId === id) setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update lesson.");
    } finally {
      setBusyId(null);
    }
  }

  async function removeLesson(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/lessons?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not delete lesson.");
      }
      setLessons((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete lesson.");
    } finally {
      setBusyId(null);
    }
  }

  async function approveAllDrafts() {
    if (drafts.length === 0) return;
    setError(null);
    await Promise.all(drafts.map((item) => updateLesson(item.id, { status: "active" })));
  }

  async function runOldChatScan(resetFromStart = false) {
    if (scanning) return;
    setScanning(true);
    setError(null);
    setScanMessage(null);
    try {
      const res = await fetch("/api/lessons/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          skipChatIds: resetFromStart ? [] : scannedIds,
          batchSize: 10,
          resetBackfillDrafts: resetFromStart,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        scanned?: number;
        scannedChatIds?: string[];
        created?: number;
        remaining?: number;
      } | null;
      if (!res.ok) throw new Error(body?.error ?? "Could not scan past chats.");
      notifyUsageChanged();
      const nextSkipped = resetFromStart
        ? [...(body?.scannedChatIds ?? [])]
        : [...new Set([...scannedIds, ...(body?.scannedChatIds ?? [])])];
      setScannedIds(nextSkipped);
      const createdCount = body?.created ?? 0;
      const scannedCount = body?.scanned ?? 0;
      const remainingCount = body?.remaining ?? 0;
      setScanMessage(
        scannedCount === 0
          ? "All eligible past chats have already been scanned."
          : `Scanned ${scannedCount} past ${scannedCount === 1 ? "chat" : "chats"} · found ${createdCount} new draft ${createdCount === 1 ? "lesson" : "lessons"}${remainingCount > 0 ? ` · ${remainingCount} remaining` : " · all caught up"}.`,
      );
      if (createdCount > 0) setTab("draft");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not scan past chats.");
    } finally {
      setScanning(false);
    }
  }

  function startEdit(item: StudioLesson) {
    setEditingId(item.id);
    setEditRule(item.rule);
    setEditMistake(item.mistake);
    setEditCategory(item.category);
  }

  return (
    <div className={embedded ? "mx-auto max-w-4xl space-y-5 px-5 py-5" : "mx-auto max-w-4xl space-y-6 px-6 py-8"}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {!embedded ? <h2 className="text-[22px] font-semibold tracking-tight text-ink">Agent memory</h2> : null}
          <p className={embedded ? "text-[13px] text-muted" : "mt-1 text-[13px] text-muted"}>
            Workshop lessons and client rules learned from past chats. Active lessons are automatically applied in Pricing, Cut List, Production Check, and Assistant.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((prev) => !prev)}
          className="btn btn-primary px-3.5 py-2 text-xs"
        >
          <Plus size={14} strokeWidth={2.3} aria-hidden="true" />
          Add rule
        </button>
      </header>

      {/* One-time / on-demand backfill scanner for existing old chats */}
      <section className="rounded-xl border border-line bg-panel p-4 shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Sparkles size={15} className="shrink-0 text-accent" aria-hidden="true" />
              <h3 className="text-[13.5px] font-semibold text-ink">Learn from old chats</h3>
              {scanStats?.modelLabel ? (
                <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[10.5px] font-medium text-accent">
                  {scanStats.modelLabel}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted">
              Scan older conversations where you corrected the agent or fixed mistakes. Extracted lessons land as drafts for you to approve below.
              {scanStats ? (
                <span className="ml-1 text-subtle">
                  ({scanStats.candidateChats} multi-turn {scanStats.candidateChats === 1 ? "chat" : "chats"} out of {scanStats.totalChats} total)
                </span>
              ) : null}
            </p>
            {scanMessage ? <p className="mt-1.5 text-xs font-medium text-accent">{scanMessage}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {drafts.some((item) => item.source === "backfill") || scannedIds.length > 0 ? (
              <button
                type="button"
                disabled={scanning || scanStats?.modelReady === false}
                onClick={() => void runOldChatScan(true)}
                title="Clear unapproved scan drafts and rescan from the first chat"
                className="btn btn-secondary shrink-0 px-3 py-2 text-xs disabled:opacity-50"
              >
                <RotateCcw size={13} aria-hidden="true" />
                Rescan from start
              </button>
            ) : null}
            <button
              type="button"
              disabled={scanning || scanStats?.modelReady === false}
              onClick={() => void runOldChatScan(false)}
              className="btn btn-primary shrink-0 px-3 py-2 text-xs disabled:opacity-50"
            >
              {scanning ? <BrandMark size={14} spinning onAccent /> : <Sparkles size={13} aria-hidden="true" />}
              {scanning ? "Scanning old chats…" : scannedIds.length > 0 ? "Scan next batch" : "Scan old chats"}
            </button>
          </div>
        </div>
      </section>

      {error ? (
        <div className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-danger">
          {error}
        </div>
      ) : null}

      {/* Add new lesson form */}
      {showAdd ? (
        <form onSubmit={handleAdd} className="space-y-3 rounded-xl border border-line bg-panel p-4 shadow-soft">
          <div className="flex items-center justify-between">
            <h3 className="text-[13.5px] font-semibold text-ink">New workshop or client rule</h3>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink"
              aria-label="Close form"
            >
              <X size={15} />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1 text-xs">
              <span className="text-muted">Applies to</span>
              <select
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as LessonScope)}
                className="w-full rounded-lg border border-line bg-bg px-2.5 py-2 text-[13px] text-ink outline-none focus:border-line-strong"
              >
                <option value="shop">Whole shop</option>
                <option value="client">Specific client</option>
              </select>
            </label>

            {newScope === "client" ? (
              <label className="block space-y-1 text-xs">
                <span className="text-muted">Client</span>
                <select
                  value={newClientId}
                  onChange={(e) => setNewClientId(e.target.value)}
                  required
                  className="w-full rounded-lg border border-line bg-bg px-2.5 py-2 text-[13px] text-ink outline-none focus:border-line-strong"
                >
                  <option value="">Choose a client…</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block space-y-1 text-xs">
                <span className="text-muted">Category</span>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as LessonCategory)}
                  className="w-full rounded-lg border border-line bg-bg px-2.5 py-2 text-[13px] text-ink outline-none focus:border-line-strong"
                >
                  {(Object.entries(CATEGORY_LABELS) as Array<[LessonCategory, string]>).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="block space-y-1 text-xs sm:col-span-3">
              <span className="text-muted">Rule to follow next time</span>
              <input
                type="text"
                required
                minLength={6}
                maxLength={500}
                value={newRule}
                onChange={(e) => setNewRule(e.target.value)}
                placeholder="e.g. Always include a steel backing strip behind pegboard hooks on MDF panels."
                className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-line-strong"
              />
            </label>

            <label className="block space-y-1 text-xs sm:col-span-3">
              <span className="text-muted">Past mistake (optional)</span>
              <input
                type="text"
                maxLength={400}
                value={newMistake}
                onChange={(e) => setNewMistake(e.target.value)}
                placeholder="e.g. Quoted hooks directly on 17 mm MDF without metal support."
                className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-line-strong"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setShowAdd(false)} className="btn btn-secondary px-3 py-1.5 text-xs">
              Cancel
            </button>
            <button type="submit" disabled={savingNew || newRule.trim().length < 6} className="btn btn-primary px-3.5 py-1.5 text-xs">
              {savingNew ? "Saving…" : "Save rule"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Drafts callout when user is on Active tab and drafts are waiting */}
      {counts.draft > 0 && tab !== "draft" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent-line/60 bg-accent-soft/50 px-4 py-3">
          <p className="text-xs font-medium text-ink">
            {counts.draft} draft {counts.draft === 1 ? "lesson" : "lessons"} waiting for your review before the agent starts using {counts.draft === 1 ? "it" : "them"}.
          </p>
          <button
            type="button"
            onClick={() => setTab("draft")}
            className="btn btn-primary px-3 py-1.5 text-xs"
          >
            Review drafts
          </button>
        </div>
      ) : null}

      {/* Toolbar: Status tabs + scope filter + search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-line bg-panel p-1 text-xs">
          {(
            [
              { id: "active", label: "Active", count: counts.active },
              { id: "draft", label: "Drafts", count: counts.draft },
              { id: "archived", label: "Archived", count: counts.archived },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                tab === item.id ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"
              }`}
            >
              {item.label}
              <span className="ml-1.5 font-mono text-[11px] opacity-75">{item.count}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tab === "draft" && drafts.length > 1 ? (
            <button
              type="button"
              onClick={() => void approveAllDrafts()}
              className="btn btn-secondary px-2.5 py-1.5 text-xs"
            >
              <CheckCheck size={13} aria-hidden="true" />
              Approve all ({drafts.length})
            </button>
          ) : null}

          <select
            aria-label="Filter by scope"
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value as "all" | LessonScope)}
            className="rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-ink outline-none focus:border-line-strong"
          >
            <option value="all">All scopes</option>
            <option value="shop">Shop-wide</option>
            <option value="client">Client-specific</option>
          </select>

          <div className="relative">
            <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-subtle" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search lessons…"
              className="w-48 rounded-lg border border-line bg-panel py-1.5 pr-3 pl-8 text-xs text-ink outline-none focus:border-line-strong"
            />
          </div>
        </div>
      </div>

      {/* Lessons list */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-line bg-panel py-12 text-xs text-muted">
          <BrandMark size={16} spinning />
          Loading lessons…
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-xl border border-line bg-panel px-6 py-10 text-center">
          <BookOpen size={24} className="mx-auto text-subtle" strokeWidth={1.6} aria-hidden="true" />
          <p className="mt-2.5 text-sm font-medium text-ink">
            {tab === "draft"
              ? "No draft lessons waiting"
              : tab === "archived"
                ? "No archived lessons"
                : "No active lessons yet"}
          </p>
          <p className="mt-1 text-xs text-muted">
            {tab === "active"
              ? "Scan your old chats above, add a rule manually, or tell the agent in chat to remember a rule for next time."
              : "Lessons detected automatically from future corrections or old chat scans will appear here."}
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {visible.map((item) => {
            const isEditing = editingId === item.id;
            const isBusy = busyId === item.id;
            return (
              <li key={item.id} className="rounded-xl border border-line bg-panel p-4 shadow-soft">
                {isEditing ? (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value as LessonCategory)}
                        className="rounded-md border border-line bg-bg px-2 py-1 text-xs text-ink outline-none"
                      >
                        {(Object.entries(CATEGORY_LABELS) as Array<[LessonCategory, string]>).map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </select>
                      {item.scope === "client" && item.clientName ? (
                        <span className="rounded-md bg-raised px-2 py-0.5 text-[11px] font-medium text-muted">
                          Client: {item.clientName}
                        </span>
                      ) : null}
                    </div>
                    <textarea
                      rows={2}
                      value={editRule}
                      onChange={(e) => setEditRule(e.target.value)}
                      className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-line-strong"
                    />
                    <input
                      type="text"
                      value={editMistake}
                      onChange={(e) => setEditMistake(e.target.value)}
                      placeholder="Past mistake (optional)"
                      className="w-full rounded-lg border border-line bg-bg px-3 py-1.5 text-xs text-ink outline-none focus:border-line-strong"
                    />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setEditingId(null)} className="btn btn-secondary px-2.5 py-1 text-xs">
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || editRule.trim().length < 6}
                        onClick={() => void updateLesson(item.id, { rule: editRule.trim(), mistake: editMistake.trim(), category: editCategory })}
                        className="btn btn-primary px-3 py-1 text-xs"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                            item.scope === "client" ? "bg-accent-soft text-accent" : "bg-raised text-ink"
                          }`}
                        >
                          {item.scope === "client" ? <Users size={11} aria-hidden="true" /> : <Wrench size={11} aria-hidden="true" />}
                          {item.scope === "client" ? item.clientName || "Client" : "Shop"}
                        </span>
                        <span className="rounded-md bg-raised px-2 py-0.5 text-muted">
                          {CATEGORY_LABELS[item.category]}
                        </span>
                        <span className="text-subtle">{SOURCE_LABELS[item.source]}</span>
                      </div>

                      <p className="text-[13.5px] leading-snug font-medium text-ink">{item.rule}</p>

                      {item.mistake ? (
                        <p className="text-xs text-muted">
                          <span className="text-subtle">Past mistake:</span> {item.mistake}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {item.status === "draft" ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void updateLesson(item.id, { status: "active" })}
                          className="btn btn-primary px-2.5 py-1.5 text-xs"
                          title="Approve lesson"
                        >
                          <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                          Approve
                        </button>
                      ) : null}

                      {item.status === "archived" ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void updateLesson(item.id, { status: "active" })}
                          className="flex h-7 items-center gap-1 rounded-md border border-line bg-bg px-2 text-xs text-ink hover:bg-raised"
                          title="Restore lesson"
                        >
                          <RotateCcw size={12} aria-hidden="true" />
                          Restore
                        </button>
                      ) : null}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => startEdit(item)}
                        aria-label="Edit lesson"
                        title="Edit"
                        className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
                      >
                        <Pencil size={13} aria-hidden="true" />
                      </button>

                      {item.status === "active" ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void updateLesson(item.id, { status: "archived" })}
                          aria-label="Archive lesson"
                          title="Archive (pause without deleting)"
                          className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
                        >
                          <Archive size={13} aria-hidden="true" />
                        </button>
                      ) : null}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void removeLesson(item.id)}
                        aria-label="Delete lesson"
                        title="Delete"
                        className="flex h-7 w-7 items-center justify-center rounded-md text-subtle transition-colors hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
