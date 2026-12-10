import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SettingsShell } from "@/components/settings/settings-shell";
import { requireStudio } from "@/lib/studio/server-data";

export const metadata: Metadata = {
  title: "Settings · ProInk",
};

export default async function SettingsLayout({ children }: LayoutProps<"/settings">) {
  const gate = await requireStudio();
  if (!gate) redirect("/login");
  return (
    <SettingsShell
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
    >
      {children}
    </SettingsShell>
  );
}
