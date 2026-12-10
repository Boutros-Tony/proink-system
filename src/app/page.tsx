import { randomInt } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Studio from "@/components/workspace/studio";
import { PROVIDERS } from "@/lib/ai/models";
import { PREVIEW_ROLE_COOKIE, resolveEffectiveAccess } from "@/lib/studio/permissions";
import { createClient } from "@/lib/supabase/server";

export default async function Home() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const { data: profile } = await supabase.from("studio_profiles").select("id, full_name, role").eq("id", data.user.id).maybeSingle();
  if (!profile) redirect("/login?error=no-access");
  const rawName =
    (typeof profile.full_name === "string" && profile.full_name.trim()) ||
    (typeof data.user.user_metadata?.display_name === "string" && data.user.user_metadata.display_name.trim()) ||
    (typeof data.user.user_metadata?.full_name === "string" && data.user.user_metadata.full_name.trim()) ||
    (typeof data.user.user_metadata?.name === "string" && data.user.user_metadata.name.trim()) ||
    (data.user.email ? data.user.email.split("@")[0].replace(/[._-]+/g, " ") : "");
  const fullName = rawName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  const firstWord = fullName.split(/\s+/)[0] ?? "";
  const userName = firstWord;
  const userEmail = data.user.email ?? "";
  const pendingEmail =
    typeof data.user.new_email === "string" &&
    data.user.new_email.trim() &&
    data.user.new_email.toLowerCase() !== userEmail.toLowerCase()
      ? data.user.new_email.trim()
      : null;
  const cookieStore = await cookies();
  const access = resolveEffectiveAccess({
    realRole: typeof profile.role === "string" ? profile.role : null,
    email: userEmail,
    previewCookie: cookieStore.get(PREVIEW_ROLE_COOKIE)?.value ?? null,
  });
  const initialProviders = Object.fromEntries(PROVIDERS.map((provider) => [provider.id, Boolean(process.env[provider.env])]));
  // Generated once on the server so SSR and client hydration render the exact same rotating greeting.
  const greetingSeed = randomInt(0, 997);
  return (
    <Studio
      userName={userName}
      greetingSeed={greetingSeed}
      initialProviders={initialProviders}
      account={{
        userId: data.user.id,
        displayName: fullName,
        email: userEmail,
        pendingEmail,
        role: access.role,
        realRole: access.realRole,
        canReadPrices: access.canReadPrices,
        canManageTeam: access.canManageTeam,
        canPreviewAsTeam: access.canPreviewAsTeam,
        previewingAsTeam: access.previewingAsTeam,
      }}
    />
  );
}
