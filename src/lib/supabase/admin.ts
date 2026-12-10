import { createClient } from "@supabase/supabase-js";

function serviceRoleKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "").trim();
}

export function hasAdminServiceKey(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() && serviceRoleKey());
}

/**
 * Server-only Supabase admin client for creating/inviting studio users in auth.users.
 * Returns null when SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEY is not configured.
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = serviceRoleKey();
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
