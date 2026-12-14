import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ManualQuotesPageClient } from "@/components/workspace/manual-pricing/manual-quotes-page";
import { requireStudio } from "@/lib/studio/server-data";

export const metadata: Metadata = {
  title: "Manual Quotes · ProInk",
};

export default async function ManualQuotesPage() {
  const gate = await requireStudio();
  if (!gate) redirect("/login");

  return (
    <ManualQuotesPageClient
      access={{
        userId: gate.userId,
        email: gate.email,
        realRole: gate.realRole,
        role: gate.role,
        canReadPrices: gate.canReadPrices,
        canManageTeam: gate.canManageTeam,
        canPreviewAsTeam: gate.canPreviewAsTeam,
        previewingAsTeam: gate.previewingAsTeam,
      }}
    />
  );
}
