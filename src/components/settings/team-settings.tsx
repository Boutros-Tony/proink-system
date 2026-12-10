"use client";

import { Check, Eye, EyeOff, Info, ShieldCheck, Trash2, UserPlus, UsersRound } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { TeamMember } from "@/app/api/team/route";
import { BrandMark } from "@/components/workspace/brand";
import { ROLE_META, STUDIO_ROLES, type StudioRole } from "@/lib/studio/permissions";

type Status = { tone: "success" | "error" | "info"; text: string };

const ROLE_BADGE: Record<StudioRole, string> = {
  admin: "bg-accent-soft text-accent border border-accent-line/60",
  manager: "bg-success-soft text-success border border-success/25",
  team: "bg-raised text-ink border border-line",
  viewer: "bg-raised text-muted border border-line",
};

function initialsFor(name: string, email: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  const handle = email.split("@")[0]?.trim() ?? "";
  return handle ? handle.slice(0, 2).toUpperCase() : "?";
}

function formatDate(iso: string | null) {
  if (!iso) return "Never";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "—";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(time);
}

export function TeamSettings({ embedded = false }: { embedded?: boolean }) {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string>("");
  const [canInviteDirect, setCanInviteDirect] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<StudioRole>("team");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [addStatus, setAddStatus] = useState<Status | null>(null);

  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [listStatus, setListStatus] = useState<Status | null>(null);

  const fetchTeam = useCallback(async () => {
    const response = await fetch("/api/team", { cache: "no-store" });
    const payload = (await response.json().catch(() => null)) as {
      members?: TeamMember[];
      canInviteDirect?: boolean;
      currentUserId?: string;
      error?: string;
    } | null;
    if (!response.ok) {
      throw new Error(payload?.error || "Could not load team members.");
    }
    return {
      members: payload?.members ?? [],
      canInviteDirect: Boolean(payload?.canInviteDirect),
      currentUserId: payload?.currentUserId ?? "",
    };
  }, []);

  const loadTeam = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await fetchTeam();
      setMembers(next.members);
      setCanInviteDirect(next.canInviteDirect);
      setCurrentUserId(next.currentUserId);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not reach the server.");
    } finally {
      setLoading(false);
    }
  }, [fetchTeam]);

  useEffect(() => {
    let live = true;
    void fetchTeam()
      .then((next) => {
        if (!live) return;
        setMembers(next.members);
        setCanInviteDirect(next.canInviteDirect);
        setCurrentUserId(next.currentUserId);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!live) return;
        setLoadError(err instanceof Error ? err.message : "Could not reach the server.");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [fetchTeam]);

  async function addMember(event: FormEvent) {
    event.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setAddStatus({ tone: "error", text: "Enter an email address." });
      return;
    }
    if (password && password.length < 6) {
      setAddStatus({ tone: "error", text: "Password must be at least 6 characters (or leave blank to email an invite)." });
      return;
    }
    setSubmitting(true);
    setAddStatus(null);
    try {
      const response = await fetch("/api/team", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: trimmedEmail,
          fullName: fullName.trim(),
          role,
          password: password || "",
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        invited?: boolean;
        error?: string;
      } | null;
      if (!response.ok) {
        setAddStatus({ tone: "error", text: payload?.error || "Could not add team member." });
        return;
      }
      setEmail("");
      setFullName("");
      setPassword("");
      setRole("team");
      setAddStatus({
        tone: "success",
        text: payload?.invited
          ? `Invite sent to ${trimmedEmail} with ${ROLE_META[role].label} access.`
          : `${trimmedEmail} added with ${ROLE_META[role].label} access.`,
      });
      await loadTeam();
    } finally {
      setSubmitting(false);
    }
  }

  async function updateRole(memberId: string, nextRole: StudioRole) {
    setBusyMemberId(memberId);
    setListStatus(null);
    try {
      const response = await fetch("/api/team", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: memberId, role: nextRole }),
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok) {
        setListStatus({ tone: "error", text: payload?.error || "Could not update role." });
        return;
      }
      setMembers((prev) => prev.map((member) => (member.id === memberId ? { ...member, role: nextRole } : member)));
      setListStatus({ tone: "success", text: `Updated role to ${ROLE_META[nextRole].label}.` });
    } finally {
      setBusyMemberId(null);
    }
  }

  async function removeMember(memberId: string) {
    setBusyMemberId(memberId);
    setListStatus(null);
    try {
      const response = await fetch("/api/team", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: memberId }),
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok) {
        setListStatus({ tone: "error", text: payload?.error || "Could not remove member." });
        return;
      }
      setMembers((prev) => prev.filter((member) => member.id !== memberId));
      setConfirmRemoveId(null);
      setListStatus({ tone: "success", text: "Studio access removed." });
    } finally {
      setBusyMemberId(null);
    }
  }

  return (
    <div className={embedded ? "px-6 py-5 pb-10" : "mx-auto max-w-4xl px-8 pt-10 pb-20"}>
      {!embedded ? (
        <header>
          <h2 className="text-2xl font-semibold tracking-tight">Team & access</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Add team members and control who can see prices, margins, and client quotations.
          </p>
        </header>
      ) : null}

      {/* Role legend */}
      <div className={`${embedded ? "" : "mt-6"} grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4`}>
        {STUDIO_ROLES.map((roleId) => (
          <div key={roleId} className="rounded-xl border border-line bg-panel px-3.5 py-3 shadow-soft">
            <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE[roleId]}`}>
              {ROLE_META[roleId].label}
            </span>
            <p className="mt-2 text-[11.5px] leading-4 text-muted">{ROLE_META[roleId].summary}</p>
          </div>
        ))}
      </div>

      {/* Add team member */}
      <section aria-labelledby="add-team-member-heading" className="mt-6 overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
        <form onSubmit={(event) => void addMember(event)}>
          <div className="px-5 pt-5 pb-5">
            <div className="flex items-start gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <UserPlus size={16} strokeWidth={2} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 id="add-team-member-heading" className="text-sm font-semibold text-ink">
                  Add team member
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  New members default to <strong>Team</strong> (full studio workflow, all prices dashed as —).
                </p>
              </div>
            </div>

            {!loading && !canInviteDirect ? (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-accent-line/60 bg-accent-soft/60 px-3.5 py-2.5 text-xs leading-5 text-ink">
                <Info size={15} strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
                <p>
                  To create accounts directly from here, add <code className="rounded bg-panel px-1 py-0.5 font-mono text-[11px]">SUPABASE_SERVICE_ROLE_KEY</code> to your server environment (<code>.env</code> and Vercel). You can also add users in Supabase Dashboard → Authentication, and they will appear below automatically to assign their role.
                </p>
              </div>
            ) : null}

            <div className="mt-4 grid gap-3.5 sm:grid-cols-2">
              <label className="block text-xs font-medium text-muted">
                Full name
                <input
                  type="text"
                  value={fullName}
                  onChange={(event) => {
                    setFullName(event.target.value);
                    setAddStatus(null);
                  }}
                  placeholder="e.g. Rami Haddad"
                  maxLength={120}
                  disabled={submitting}
                  className="field mt-1.5"
                />
              </label>

              <label className="block text-xs font-medium text-muted">
                Email address
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setAddStatus(null);
                  }}
                  placeholder="name@company.com"
                  disabled={submitting}
                  className="field mt-1.5"
                />
              </label>

              <label className="block text-xs font-medium text-muted">
                Role
                <select
                  value={role}
                  onChange={(event) => setRole(event.target.value as StudioRole)}
                  disabled={submitting}
                  className="field mt-1.5"
                >
                  {STUDIO_ROLES.map((roleId) => (
                    <option key={roleId} value={roleId}>
                      {ROLE_META[roleId].label} — {roleId === "admin" || roleId === "manager" ? "Can read prices" : "Prices hidden (—)"}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-medium text-muted">
                Initial password <span className="font-normal text-subtle">(optional — blank sends email invite)</span>
                <span className="relative mt-1.5 block">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setAddStatus(null);
                    }}
                    placeholder="At least 6 characters"
                    disabled={submitting}
                    className="field pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute top-1/2 right-1.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
                  >
                    {showPassword ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                  </button>
                </span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
            <div className="min-w-0 text-xs">
              {addStatus?.tone === "error" ? <p role="alert" className="text-danger">{addStatus.text}</p> : null}
              {addStatus?.tone === "success" ? (
                <p role="status" className="inline-flex items-center gap-1.5 font-medium text-success">
                  <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                  {addStatus.text}
                </p>
              ) : null}
            </div>
            <button type="submit" disabled={submitting || !email.trim()} className="btn btn-primary">
              {submitting ? <BrandMark size={15} spinning onAccent /> : <UserPlus size={14} strokeWidth={2.1} aria-hidden="true" />}
              {submitting ? "Adding…" : password ? "Create account" : "Invite member"}
            </button>
          </div>
        </form>
      </section>

      {/* Member directory */}
      <section aria-labelledby="team-members-heading" className="mt-6 overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5">
            <UsersRound size={16} strokeWidth={2} aria-hidden="true" className="text-muted" />
            <h3 id="team-members-heading" className="text-sm font-semibold text-ink">
              Studio members ({members.length})
            </h3>
          </div>
          {listStatus ? (
            <p
              role={listStatus.tone === "error" ? "alert" : "status"}
              className={`text-xs font-medium ${listStatus.tone === "error" ? "text-danger" : "text-success"}`}
            >
              {listStatus.text}
            </p>
          ) : null}
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted">
            <BrandMark size={16} spinning />
            <span>Loading team…</span>
          </div>
        ) : loadError ? (
          <p role="alert" className="px-5 py-8 text-center text-xs text-danger">
            {loadError}
          </p>
        ) : members.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-muted">No studio members found.</p>
        ) : (
          <ul className="divide-y divide-line">
            {members.map((member) => {
              const isSelf = member.id === currentUserId;
              const isBusy = busyMemberId === member.id;
              const confirmingRemove = confirmRemoveId === member.id;
              const displayName = member.fullName || member.email.split("@")[0] || "Unnamed user";

              return (
                <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent"
                    >
                      {initialsFor(displayName, member.email)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-[13.5px] font-semibold text-ink">{displayName}</p>
                        {isSelf ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                            <ShieldCheck size={11} strokeWidth={2.2} aria-hidden="true" />
                            You
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {member.email || member.id} · Last sign-in: {formatDate(member.lastSignInAt)}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <select
                      aria-label={`Role for ${displayName}`}
                      value={member.role}
                      disabled={isSelf || isBusy}
                      onChange={(event) => void updateRole(member.id, event.target.value as StudioRole)}
                      className="field h-8.5 w-32 py-1 text-xs font-medium disabled:opacity-60"
                    >
                      {STUDIO_ROLES.map((roleId) => (
                        <option key={roleId} value={roleId}>
                          {ROLE_META[roleId].label}
                        </option>
                      ))}
                    </select>

                    {!isSelf ? (
                      confirmingRemove ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void removeMember(member.id)}
                            className="inline-flex h-8.5 items-center rounded-lg border border-danger/30 bg-danger-soft px-2.5 text-xs font-semibold text-danger transition-colors hover:bg-danger hover:text-white disabled:opacity-50"
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmRemoveId(null)}
                            className="inline-flex h-8.5 items-center rounded-lg border border-line bg-panel px-2 text-xs text-muted hover:bg-raised hover:text-ink"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmRemoveId(member.id)}
                          title="Remove studio access"
                          aria-label={`Remove ${displayName}`}
                          className="flex h-8.5 w-8.5 items-center justify-center rounded-lg border border-line bg-panel text-muted transition-colors hover:border-danger/30 hover:bg-danger-soft hover:text-danger disabled:opacity-40"
                        >
                          <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                        </button>
                      )
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
