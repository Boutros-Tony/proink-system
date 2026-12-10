import { redirect } from "next/navigation";
import { TeamSettings } from "@/components/settings/team-settings";
import { requireStudio } from "@/lib/studio/server-data";

export default async function TeamSettingsPage() {
  const gate = await requireStudio();
  if (!gate) redirect("/login");
  if (!gate.canManageTeam) redirect("/settings/account");
  return <TeamSettings />;
}
