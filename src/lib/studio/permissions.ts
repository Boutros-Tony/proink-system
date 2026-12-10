import { formatCents } from "@/lib/format";
import type { Costing } from "@/lib/systems/costing";
import type { PriceBook } from "@/lib/systems/materials";
import type { DesignDocument } from "@/lib/systems/modular/schema";

export const STUDIO_ROLES = ["admin", "manager", "team", "viewer"] as const;
export type StudioRole = (typeof STUDIO_ROLES)[number];

/** Only this admin account sees the "Preview as Team" toggle. */
export const PREVIEW_AS_TEAM_EMAIL = "hello@tonyboutros.com";
export const PREVIEW_ROLE_COOKIE = "proink_preview_role";
export const PRICE_DASH = "—";

export const ROLE_META: Record<StudioRole, { label: string; summary: string }> = {
  admin: {
    label: "Admin",
    summary: "Full access, prices, quotations, and team management",
  },
  manager: {
    label: "Manager",
    summary: "Full studio access including prices, margins, and quotations",
  },
  team: {
    label: "Team",
    summary: "Full design & workshop workflow; all prices and margins hidden (—)",
  },
  viewer: {
    label: "Viewer",
    summary: "Read-only studio access; all prices and margins hidden (—)",
  },
};

export function normalizeStudioRole(raw: string | null | undefined): StudioRole {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "admin") return "admin";
  if (value === "manager" || value === "estimator") return "manager";
  if (value === "viewer") return "viewer";
  return "team";
}

export function isStudioRole(value: unknown): value is StudioRole {
  return typeof value === "string" && (STUDIO_ROLES as readonly string[]).includes(value);
}

export function canReadPrices(role: string | null | undefined): boolean {
  const normalized = normalizeStudioRole(role);
  return normalized === "admin" || normalized === "manager";
}

export function canSendQuotes(role: string | null | undefined): boolean {
  return canReadPrices(role);
}

export function canWriteStudio(role: string | null | undefined): boolean {
  const normalized = normalizeStudioRole(role);
  return normalized === "admin" || normalized === "manager" || normalized === "team";
}

export function canManageTeam(role: string | null | undefined): boolean {
  return normalizeStudioRole(role) === "admin";
}

export function canPreviewAsTeam(role: string | null | undefined, email: string | null | undefined): boolean {
  if (normalizeStudioRole(role) !== "admin") return false;
  return (email ?? "").trim().toLowerCase() === PREVIEW_AS_TEAM_EMAIL;
}

export type EffectiveAccess = {
  realRole: StudioRole;
  role: StudioRole;
  canReadPrices: boolean;
  canWrite: boolean;
  canManageTeam: boolean;
  canPreviewAsTeam: boolean;
  previewingAsTeam: boolean;
};

export function resolveEffectiveAccess(input: {
  realRole: string | null | undefined;
  email: string | null | undefined;
  previewCookie?: string | null;
}): EffectiveAccess {
  const realRole = normalizeStudioRole(input.realRole);
  const previewAllowed = canPreviewAsTeam(realRole, input.email);
  const previewingAsTeam = previewAllowed && input.previewCookie === "team";
  const role: StudioRole = previewingAsTeam ? "team" : realRole;
  return {
    realRole,
    role,
    canReadPrices: canReadPrices(role),
    canWrite: canWriteStudio(role),
    canManageTeam: canManageTeam(realRole) && !previewingAsTeam,
    canPreviewAsTeam: previewAllowed,
    previewingAsTeam,
  };
}

/** Format a cent amount, or return a dash when the user cannot read prices. */
export function formatPrice(cents: number | null | undefined, showPrices: boolean, currency = "USD"): string {
  if (!showPrices || cents === null || cents === undefined || !Number.isFinite(cents)) return PRICE_DASH;
  return formatCents(cents, currency);
}

/**
 * Redact explicit currency amounts (e.g. $1,250.00, USD 450, 320 USD, US$ 90) and
 * margin percentage disclosures in free text while preserving millimeter dimensions and quantities.
 */
export function redactPriceText(text: string): string {
  if (!text) return text;
  let next = text;
  // Currency prefix: US$1,234.56 / $1,234.56 / USD 1,234.56
  next = next.replace(/(?:US\$|USD|\$)\s*[+-]?\d[\d,]*(?:\.\d+)?(?:\s*\/\s*(?:m2|m²|board|sheet|pc|pcs|unit|each|hr|hour|day|trip|set|kg|m|meter|liter|l))?/gi, PRICE_DASH);
  // Currency suffix: 1,234.56 USD / 1,234$
  next = next.replace(/[+-]?\d[\d,]*(?:\.\d+)?\s*(?:USD|US\$|\$)/gi, PRICE_DASH);
  // Explicit margin percentages: "20% margin" or "margin: 20%" or "default margin 20%"
  next = next.replace(/\b((?:default\s+)?margin\s*(?:is|of|:|=)?\s*)\d+(?:\.\d+)?%/gi, `$1${PRICE_DASH}`);
  next = next.replace(/\b\d+(?:\.\d+)?%(\s+margin)\b/gi, `${PRICE_DASH}$1`);
  return next;
}

/** Return a copy of a PriceBook with all prices zeroed while keeping board sizes, names, units, and rules intact. */
export function stripPriceBookPrices(book: PriceBook): PriceBook {
  return {
    ...book,
    materials: book.materials.map((material) => ({ ...material, priceCents: 0 })),
    items: book.items.map((item) => ({ ...item, priceCents: 0 })),
    catalog: {},
  };
}

/** Return a copy of a DesignDocument with jobMaterials[*].priceCents zeroed. */
export function stripDocumentPrices(document: DesignDocument): DesignDocument {
  if (!document.jobMaterials?.length) return document;
  return {
    ...document,
    jobMaterials: document.jobMaterials.map((material) => ({ ...material, priceCents: 0 })),
  };
}

/** Return a copy of Costing with all dollar/cent values stripped while preserving quantities, descriptions, and quote terms. */
export function stripCostingPrices(costing: Costing): Costing {
  const overrides: Costing["overrides"] = {};
  for (const [key, value] of Object.entries(costing.overrides)) {
    const clean: Costing["overrides"][string] = {};
    if (value.quantity !== undefined) clean.quantity = value.quantity;
    if (value.excluded !== undefined) clean.excluded = value.excluded;
    if (Object.keys(clean).length > 0) overrides[key] = clean;
  }
  return {
    ...costing,
    overrides,
    extras: costing.extras.map((extra) => ({ ...extra, unitCents: 0 })),
    review: costing.review
      ? {
          ...costing.review,
          summary: redactPriceText(costing.review.summary),
          suggestions: costing.review.suggestions.map((suggestion) => ({ ...suggestion, unitCents: 0 })),
        }
      : null,
    sections: costing.sections.map((section) => ({
      ...section,
      sellCents: 0,
      allocations: section.allocations.map((allocation) => ({ ...allocation, cents: 0 })),
    })),
  };
}

const PRICE_NUMBER_KEYS = new Set([
  "priceCents",
  "price_cents",
  "unitCents",
  "unit_cents",
  "unitCostCents",
  "unit_cost_cents",
  "totalCents",
  "total_cents",
  "totalCostCents",
  "total_cost_cents",
  "costCents",
  "cost_cents",
  "sellCents",
  "sell_cents",
  "vatCents",
  "vat_cents",
  "grandTotalCents",
  "grand_total_cents",
  "grandTotalUsd",
  "subtotalCents",
  "marginPercent",
  "margin_percent",
  "unitUsd",
  "priceUsd",
  "cents",
]);

/** Recursively strip price/margin fields from arbitrary tool outputs before sending to non-price roles or the LLM. */
export function stripToolOutputPrices<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactPriceText(value) as T;
  if (Array.isArray(value)) return value.map((item) => stripToolOutputPrices(item)) as T;
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (PRICE_NUMBER_KEYS.has(key)) {
        out[key] = null;
      } else if (key === "pdfPath" || key === "pdf_path") {
        out[key] = null;
      } else {
        out[key] = stripToolOutputPrices(entry);
      }
    }
    return out as T;
  }
  return value;
}
