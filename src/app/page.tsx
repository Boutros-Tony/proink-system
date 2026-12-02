import { redirect } from "next/navigation";
import Studio from "@/components/workspace/studio";
import { createClient } from "@/lib/supabase/server";

export default async function Home() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const { data: profile } = await supabase.from("studio_profiles").select("id, full_name").eq("id", data.user.id).maybeSingle();
  if (!profile) redirect("/login?error=no-access");
  const rawName =
    (typeof profile.full_name === "string" && profile.full_name.trim()) ||
    (typeof data.user.user_metadata?.full_name === "string" && data.user.user_metadata.full_name.trim()) ||
    (typeof data.user.user_metadata?.name === "string" && data.user.user_metadata.name.trim()) ||
    (data.user.email ? data.user.email.split("@")[0].replace(/[._-]+/g, " ") : "");
  const firstWord = rawName.trim().split(/\s+/)[0] ?? "";
  const userName = firstWord ? firstWord.charAt(0).toUpperCase() + firstWord.slice(1) : "";
  return <Studio userName={userName} />;
}
