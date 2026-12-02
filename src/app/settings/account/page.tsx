import { redirect } from "next/navigation";
import { AccountSettings } from "@/components/settings/account-settings";
import { createClient } from "@/lib/supabase/server";

export default async function AccountPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");

  const { data: profile } = await supabase
    .from("studio_profiles")
    .select("full_name, role")
    .eq("id", data.user.id)
    .maybeSingle();

  const displayName =
    (typeof profile?.full_name === "string" && profile.full_name.trim()) ||
    (typeof data.user.user_metadata?.display_name === "string" && data.user.user_metadata.display_name.trim()) ||
    (typeof data.user.user_metadata?.full_name === "string" && data.user.user_metadata.full_name.trim()) ||
    (typeof data.user.user_metadata?.name === "string" && data.user.user_metadata.name.trim()) ||
    "";

  const email = data.user.email ?? "";
  const pendingEmail =
    typeof data.user.new_email === "string" && data.user.new_email.trim() && data.user.new_email.toLowerCase() !== email.toLowerCase()
      ? data.user.new_email.trim()
      : null;

  return (
    <AccountSettings
      userId={data.user.id}
      initialDisplayName={displayName}
      initialEmail={email}
      initialPendingEmail={pendingEmail}
      role={typeof profile?.role === "string" ? profile.role : null}
    />
  );
}
