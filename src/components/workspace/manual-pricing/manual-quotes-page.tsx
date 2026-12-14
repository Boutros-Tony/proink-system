"use client";

import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { ManualPricingPanel } from "@/components/workspace/manual-pricing/manual-pricing-panel";
import { initStudioAccess } from "@/lib/studio/access";
import { loadShop, startCloudSync } from "@/lib/studio/cloud";
import type { StudioRole } from "@/lib/studio/permissions";
import { getPriceBook, getServerPriceBook, subscribePriceBook } from "@/lib/studio/price-book";

export type ManualQuotesPageAccess = {
  userId: string;
  email: string;
  realRole: StudioRole;
  role: StudioRole;
  canReadPrices: boolean;
  canManageTeam: boolean;
  canPreviewAsTeam: boolean;
  previewingAsTeam: boolean;
};

export function ManualQuotesPageClient({ access }: { access: ManualQuotesPageAccess }) {
  const router = useRouter();
  const priceBook = useSyncExternalStore(subscribePriceBook, getPriceBook, getServerPriceBook);

  // Sync access store before any child renders or loadShop() runs.
  initStudioAccess({
    userId: access.userId,
    email: access.email,
    realRole: access.realRole,
    previewingAsTeam: access.previewingAsTeam,
  });

  useEffect(() => {
    initStudioAccess({
      userId: access.userId,
      email: access.email,
      realRole: access.realRole,
      previewingAsTeam: access.previewingAsTeam,
    });
    startCloudSync();
    void loadShop();
  }, [access.userId, access.email, access.realRole, access.previewingAsTeam]);

  return <ManualPricingPanel priceBook={priceBook} onClose={() => router.push("/")} />;
}
