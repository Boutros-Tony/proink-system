"use client";

import {
  BookOpen,
  Brain,
  ChevronsUpDown,
  Eye,
  FileClock,
  Gauge,
  LogOut,
  ShieldCheck,
  SunMoon,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandMark } from "@/components/workspace/brand";
import { switchPreviewAsTeam } from "@/components/workspace/preview-role-banner";
import type { StudioModalId } from "@/components/workspace/studio-modal";
import { ThemeToggle } from "@/components/workspace/theme-toggle";
import { createClient } from "@/lib/supabase/client";

type NavModalItem = {
  id: StudioModalId;
  label: string;
  Icon: LucideIcon;
  requiresPriceAccess?: boolean;
  requiresAdmin?: boolean;
};

const MENU_LINKS: NavModalItem[] = [
  { id: "account", label: "Account", Icon: UserRound },
  { id: "team", label: "Team & access", Icon: ShieldCheck, requiresAdmin: true },
  { id: "materials", label: "Price book", Icon: BookOpen },
  { id: "clients", label: "Clients", Icon: Users },
  { id: "lessons", label: "Agent memory", Icon: Brain },
  { id: "past-quotes", label: "Past quotes", Icon: FileClock, requiresPriceAccess: true },
  { id: "usage", label: "Usage", Icon: Gauge },
];

/** Claude-style bottom-left user profile trigger & floating popover menu. */
export function ProfileMenu({
  open: sidebarOpen,
  displayName,
  email,
  canReadPrices = true,
  canManageTeam = false,
  canPreviewAsTeam = false,
  previewingAsTeam = false,
  onOpenModal,
}: {
  open: boolean;
  displayName?: string;
  email?: string;
  canReadPrices?: boolean;
  canManageTeam?: boolean;
  canPreviewAsTeam?: boolean;
  previewingAsTeam?: boolean;
  onOpenModal: (modal: StudioModalId) => void;
}) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [switchingPreview, setSwitchingPreview] = useState(false);
  const [coords, setCoords] = useState<{ left: number; bottom: number; width: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const label = displayName?.trim() || email?.split("@")[0] || "Account";

  function computePosition() {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const width = 236;
    if (sidebarOpen) {
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 12));
      const bottom = Math.max(12, window.innerHeight - rect.top + 8);
      setCoords({ left, bottom, width });
    } else {
      const left = Math.min(rect.right + 10, window.innerWidth - width - 12);
      const bottom = 12;
      setCoords({ left, bottom, width });
    }
  }

  function toggleMenu() {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    computePosition();
    setMenuOpen(true);
  }

  useEffect(() => {
    if (!menuOpen) return;

    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setMenuOpen(false);
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        buttonRef.current?.focus();
      }
    }

    function onReposition() {
      computePosition();
    }

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onReposition);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onReposition);
    };
  });

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await createClient().auth.signOut();
      setMenuOpen(false);
      router.replace("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  async function togglePreview() {
    if (switchingPreview) return;
    setSwitchingPreview(true);
    try {
      setMenuOpen(false);
      await switchPreviewAsTeam(!previewingAsTeam);
    } finally {
      setSwitchingPreview(false);
    }
  }

  const visibleLinks = MENU_LINKS.filter((item) => {
    if (item.requiresAdmin && !canManageTeam) return false;
    if (item.requiresPriceAccess && !canReadPrices) return false;
    return true;
  });

  const avatar = (
    <span
      aria-hidden="true"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent shadow-[0_1px_2px_rgb(12_39_133/0.18)]"
    >
      <UserRound size={13.5} strokeWidth={2.25} />
    </span>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggleMenu}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={label}
        title={sidebarOpen ? undefined : label}
        className={`flex items-center rounded-xl border shadow-[0_1px_2px_rgb(12_39_133/0.04)] transition-colors ${
          sidebarOpen
            ? "h-9 min-w-0 flex-1 gap-2 px-2 text-left"
            : "h-9 w-9 justify-center"
        } ${
          menuOpen
            ? "border-accent-line bg-panel text-ink"
            : "border-sidebar-line bg-panel text-ink hover:border-line-strong hover:bg-raised/60"
        }`}
      >
        {avatar}
        {sidebarOpen ? (
          <>
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
              {label}
            </span>
            <ChevronsUpDown
              size={14}
              strokeWidth={2}
              aria-hidden="true"
              className={`shrink-0 transition-colors ${menuOpen ? "text-accent" : "text-subtle"}`}
            />
          </>
        ) : null}
      </button>

      {menuOpen && coords && typeof window !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label="Account and workspace menu"
              style={{
                position: "fixed",
                left: coords.left,
                bottom: coords.bottom,
                width: coords.width,
              }}
              className="animate-pop z-50 rounded-2xl border border-line bg-panel p-1.5 shadow-pop"
            >
              {/* User identity header */}
              <div className="flex items-center gap-2.5 px-2.5 py-2">
                {avatar}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold leading-tight text-ink">{label}</p>
                  {email ? (
                    <p className="mt-0.5 truncate text-[11px] leading-tight text-muted">{email}</p>
                  ) : null}
                </div>
              </div>

              <div className="my-1 border-t border-line/80" role="separator" />

              {/* Page popup triggers */}
              <div className="space-y-0.5">
                {visibleLinks.map(({ id, label: itemLabel, Icon }) => {
                  const shownLabel = id === "materials" && !canReadPrices ? "Materials & rules" : itemLabel;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenModal(id);
                      }}
                      className="flex h-8.5 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-ink/85 transition-colors hover:bg-raised hover:text-ink"
                    >
                      <Icon size={15} strokeWidth={1.9} aria-hidden="true" className="shrink-0 text-muted" />
                      <span className="truncate">{shownLabel}</span>
                    </button>
                  );
                })}
              </div>

              {canPreviewAsTeam ? (
                <>
                  <div className="my-1 border-t border-line/80" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={switchingPreview}
                    onClick={() => void togglePreview()}
                    className={`flex h-8.5 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium transition-colors disabled:opacity-50 ${
                      previewingAsTeam
                        ? "bg-warn-soft text-warn hover:bg-warn-soft/80"
                        : "text-ink/85 hover:bg-raised hover:text-ink"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Eye size={15} strokeWidth={1.9} aria-hidden="true" className={previewingAsTeam ? "shrink-0 text-warn" : "shrink-0 text-muted"} />
                      <span className="truncate">{previewingAsTeam ? "Exit Team preview" : "Preview as Team"}</span>
                    </span>
                    {previewingAsTeam ? (
                      <span className="rounded-full bg-warn/15 px-1.5 py-0.5 text-[10px] font-semibold">ON</span>
                    ) : null}
                  </button>
                </>
              ) : null}

              <div className="my-1 border-t border-line/80" role="separator" />

              {/* Inline theme switcher */}
              <div className="flex h-9 items-center justify-between gap-2 rounded-lg px-2.5">
                <span className="flex items-center gap-2.5 text-[13px] font-medium text-ink/85">
                  <SunMoon size={15} strokeWidth={1.9} aria-hidden="true" className="shrink-0 text-muted" />
                  <span>Theme</span>
                </span>
                <ThemeToggle />
              </div>

              <div className="my-1 border-t border-line/80" role="separator" />

              {/* Sign out */}
              <button
                type="button"
                role="menuitem"
                disabled={signingOut}
                onClick={() => void signOut()}
                className="flex h-8.5 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-ink/85 transition-colors hover:bg-danger-soft hover:text-danger disabled:opacity-50"
              >
                {signingOut ? (
                  <BrandMark size={15} spinning />
                ) : (
                  <LogOut size={15} strokeWidth={1.9} aria-hidden="true" className="shrink-0 text-muted" />
                )}
                <span>{signingOut ? "Signing out…" : "Log out"}</span>
              </button>
            </div>,
            window.document.body,
          )
        : null}
    </>
  );
}
