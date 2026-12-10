"use client";

import { BookOpen, Brain, FileClock, Gauge, ShieldCheck, UserRound, Users, X, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { AccountSettings } from "@/components/settings/account-settings";
import { ClientsSettings } from "@/components/settings/clients-settings";
import { LessonsSettings } from "@/components/settings/lessons-settings";
import { MaterialsSettings } from "@/components/settings/materials-settings";
import { PastQuotesSettings } from "@/components/settings/past-quotes-settings";
import { TeamSettings } from "@/components/settings/team-settings";
import { UsageSettings } from "@/components/settings/usage-settings";
import { BrandMark } from "@/components/workspace/brand";
import type { PastQuote } from "@/lib/archive/past-quotes";
import type { StudioRole } from "@/lib/studio/permissions";

export type StudioModalId = "account" | "team" | "materials" | "clients" | "lessons" | "past-quotes" | "usage";

export type StudioUserAccount = {
  userId: string;
  displayName: string;
  email: string;
  pendingEmail: string | null;
  role: StudioRole | string | null;
  realRole: StudioRole;
  canReadPrices: boolean;
  canManageTeam: boolean;
  canPreviewAsTeam: boolean;
  previewingAsTeam: boolean;
};

type ModalConfig = {
  title: string;
  subtitle: string;
  Icon: LucideIcon;
  widthClass: string;
};

const MODAL_CONFIG: Record<StudioModalId, ModalConfig> = {
  account: {
    title: "Account",
    subtitle: "Name, email, and password",
    Icon: UserRound,
    widthClass: "max-w-[680px]",
  },
  team: {
    title: "Team & access",
    subtitle: "Add team members and control who can see prices",
    Icon: ShieldCheck,
    widthClass: "max-w-[880px]",
  },
  materials: {
    title: "Price book",
    subtitle: "Boards, items, stand system, and finishing rules",
    Icon: BookOpen,
    widthClass: "max-w-[1040px]",
  },
  clients: {
    title: "Clients",
    subtitle: "Companies, contacts, and stand locations",
    Icon: Users,
    widthClass: "max-w-[820px]",
  },
  lessons: {
    title: "Agent memory",
    subtitle: "Workshop lessons and client rules learned from old chats",
    Icon: Brain,
    widthClass: "max-w-[860px]",
  },
  "past-quotes": {
    title: "Past quotes",
    subtitle: "Proformas from the mailbox",
    Icon: FileClock,
    widthClass: "max-w-[1040px]",
  },
  usage: {
    title: "Usage",
    subtitle: "Google Gemini spend across chats, simulations, and tools",
    Icon: Gauge,
    widthClass: "max-w-[820px]",
  },
};

function PastQuotesBody() {
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; quotes: PastQuote[] | null; showFiles: boolean }
    | { status: "error" }
  >({ status: "loading" });

  useEffect(() => {
    let live = true;
    void fetch("/api/archive/past-quotes")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("failed"))))
      .then((payload: { quotes?: PastQuote[] | null; showFiles?: boolean }) => {
        if (!live) return;
        setState({
          status: "ready",
          quotes: payload.quotes ?? null,
          showFiles: Boolean(payload.showFiles),
        });
      })
      .catch(() => {
        if (live) setState({ status: "error" });
      });
    return () => {
      live = false;
    };
  }, []);

  if (state.status === "loading") {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-xs text-muted">
        <BrandMark size={16} spinning />
        <span>Loading past quotes…</span>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <p className="px-6 py-16 text-center text-sm text-muted">
        Could not load past quotes right now.
      </p>
    );
  }

  return <PastQuotesSettings quotes={state.quotes} showFiles={state.showFiles} embedded />;
}

/** Focused modal dialog for Account, Team, Price book, Clients, Past quotes, and Usage. */
export function StudioModal({
  modal,
  account,
  onOpenQuotation,
  onClose,
}: {
  modal: StudioModalId;
  account?: StudioUserAccount;
  onOpenQuotation?: (chatId: string) => void;
  onClose: () => void;
}) {
  const canReadPrices = account?.canReadPrices ?? false;
  const canManageTeam = account?.canManageTeam ?? false;
  const baseConfig = MODAL_CONFIG[modal];
  const config =
    modal === "materials" && !canReadPrices
      ? { ...baseConfig, title: "Materials & rules", subtitle: "Boards, items, stand system, and finishing rules (prices hidden)" }
      : modal === "usage" && !canReadPrices
        ? { ...baseConfig, subtitle: "Your Google Gemini spend across chats, simulations, and tools" }
        : baseConfig;
  const Icon = config.Icon;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`animate-pop flex h-[min(86dvh,820px)] w-full ${config.widthClass} flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-pop`}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-accent-line/60 bg-accent-soft/80 text-accent"
            >
              <Icon size={14.5} strokeWidth={2.1} />
            </span>
            <div className="min-w-0">
              <h2 id="studio-modal-title" className="truncate text-[14.5px] font-semibold leading-tight tracking-tight text-ink">
                {config.title}
              </h2>
              <p className="mt-0.5 hidden truncate text-[11.5px] leading-tight text-muted sm:block">
                {config.subtitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${config.title}`}
            title="Close (Esc)"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
          >
            <X size={16} strokeWidth={2.1} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-bg">
          {modal === "team" && canManageTeam ? <TeamSettings embedded /> : null}
          {modal === "materials" ? <MaterialsSettings embedded /> : null}
          {modal === "clients" ? (
            <ClientsSettings
              embedded
              onOpenQuotation={
                onOpenQuotation
                  ? (chatId) => {
                      onClose();
                      onOpenQuotation(chatId);
                    }
                  : undefined
              }
            />
          ) : null}
          {modal === "lessons" ? <LessonsSettings embedded /> : null}
          {modal === "usage" ? (
            <UsageSettings
              embedded
              onOpenChat={
                onOpenQuotation
                  ? (chatId) => {
                      onClose();
                      onOpenQuotation(chatId);
                    }
                  : undefined
              }
            />
          ) : null}
          {modal === "past-quotes" && canReadPrices ? <PastQuotesBody /> : null}
          {modal === "account" && account ? (
            <AccountSettings
              userId={account.userId}
              initialDisplayName={account.displayName}
              initialEmail={account.email}
              initialPendingEmail={account.pendingEmail}
              role={account.role}
              embedded
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
