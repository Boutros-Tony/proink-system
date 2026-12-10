import { z } from "zod";
import { STUDIO_ROLES, normalizeStudioRole, type StudioRole } from "@/lib/studio/permissions";
import { requireStudio } from "@/lib/studio/server-data";
import { createAdminClient, hasAdminServiceKey } from "@/lib/supabase/admin";

export type TeamMember = {
  id: string;
  email: string;
  fullName: string;
  role: StudioRole;
  createdAt: string;
  lastSignInAt: string | null;
};

const addMemberSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  fullName: z.string().trim().max(120).optional().default(""),
  role: z.enum(STUDIO_ROLES).default("team"),
  password: z.string().min(6, "Password must be at least 6 characters.").max(128).optional().or(z.literal("")),
});

const updateMemberSchema = z.object({
  id: z.string().uuid("Invalid member ID."),
  role: z.enum(STUDIO_ROLES).optional(),
  fullName: z.string().trim().min(1).max(120).optional(),
});

const deleteMemberSchema = z.object({
  id: z.string().uuid("Invalid member ID."),
});

async function requireAdmin() {
  const gate = await requireStudio();
  if (!gate) return { error: Response.json({ error: "Sign in required." }, { status: 401 }) };
  if (gate.realRole !== "admin") {
    return { error: Response.json({ error: "Admin access required." }, { status: 403 }) };
  }
  return { gate };
}

export async function GET() {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;
  const { gate } = auth;

  const rpc = await gate.supabase.rpc("studio_list_team");
  if (!rpc.error && Array.isArray(rpc.data)) {
    const members: TeamMember[] = (rpc.data as Array<{
      id: string;
      email: string | null;
      full_name: string | null;
      role: string | null;
      created_at: string;
      last_sign_in_at: string | null;
    }>).map((row) => ({
      id: row.id,
      email: row.email ?? "",
      fullName: row.full_name ?? "",
      role: normalizeStudioRole(row.role),
      createdAt: row.created_at,
      lastSignInAt: row.last_sign_in_at,
    }));
    return Response.json({
      members,
      canInviteDirect: hasAdminServiceKey(),
      currentUserId: gate.userId,
    });
  }

  // Fallback for an unmigrated database.
  const { data, error } = await gate.supabase
    .from("studio_profiles")
    .select("id, full_name, role, created_at")
    .order("created_at", { ascending: true });
  if (error) return Response.json({ error: error.message }, { status: 400 });
  const members: TeamMember[] = (data ?? []).map((row) => ({
    id: String(row.id),
    email: row.id === gate.userId ? gate.email : "",
    fullName: typeof row.full_name === "string" ? row.full_name : "",
    role: normalizeStudioRole(typeof row.role === "string" ? row.role : null),
    createdAt: String(row.created_at ?? ""),
    lastSignInAt: null,
  }));
  return Response.json({
    members,
    canInviteDirect: hasAdminServiceKey(),
    currentUserId: gate.userId,
  });
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const raw = await request.json().catch(() => null);
  const parsed = addMemberSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Check the member details." }, { status: 400 });
  }

  const adminClient = createAdminClient();
  if (!adminClient) {
    return Response.json(
      {
        error:
          "Add SUPABASE_SERVICE_ROLE_KEY to your server environment (.env / Vercel) to create or invite accounts directly from Studio. You can also create the user in Supabase Auth Dashboard and assign their role here.",
        needsServiceKey: true,
      },
      { status: 503 },
    );
  }

  const { email, fullName, role, password } = parsed.data;
  const cleanEmail = email.toLowerCase();
  const displayName = fullName.trim() || cleanEmail.split("@")[0].replace(/[._-]+/g, " ");

  let userId: string | null = null;
  let invited = false;

  if (password && password.length >= 6) {
    const created = await adminClient.auth.admin.createUser({
      email: cleanEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: displayName, display_name: displayName, name: displayName },
    });
    if (created.error) {
      // If the user already exists in auth.users (e.g. from the public website), attach a studio profile cleanly.
      if (/already|registered|exists/i.test(created.error.message)) {
        userId = await findAuthUserIdByEmail(adminClient, cleanEmail);
        if (!userId) return Response.json({ error: created.error.message }, { status: 400 });
      } else {
        return Response.json({ error: created.error.message }, { status: 400 });
      }
    } else {
      userId = created.data.user.id;
    }
  } else {
    const origin = request.headers.get("origin") ?? undefined;
    const invite = await adminClient.auth.admin.inviteUserByEmail(cleanEmail, {
      data: { full_name: displayName, display_name: displayName, name: displayName },
      ...(origin ? { redirectTo: `${origin}/login` } : {}),
    });
    if (invite.error) {
      if (/already|registered|exists/i.test(invite.error.message)) {
        userId = await findAuthUserIdByEmail(adminClient, cleanEmail);
        if (!userId) return Response.json({ error: invite.error.message }, { status: 400 });
      } else {
        return Response.json({ error: invite.error.message }, { status: 400 });
      }
    } else {
      userId = invite.data.user.id;
      invited = true;
    }
  }

  const { error: profileError } = await adminClient
    .from("studio_profiles")
    .upsert({ id: userId, full_name: displayName, role }, { onConflict: "id" });
  if (profileError) {
    return Response.json({ error: profileError.message }, { status: 400 });
  }

  return Response.json({
    ok: true,
    invited,
    member: {
      id: userId,
      email: cleanEmail,
      fullName: displayName,
      role,
      createdAt: new Date().toISOString(),
      lastSignInAt: null,
    } satisfies TeamMember,
  });
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;
  const { gate } = auth;

  const raw = await request.json().catch(() => null);
  const parsed = updateMemberSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid update." }, { status: 400 });
  }

  const { id, role, fullName } = parsed.data;
  if (id === gate.userId && role && role !== "admin") {
    return Response.json({ error: "You cannot demote your own admin account. Use Preview as Team instead." }, { status: 400 });
  }

  const patch: Record<string, string> = {};
  if (role) patch.role = role;
  if (fullName) patch.full_name = fullName;
  if (Object.keys(patch).length === 0) {
    return Response.json({ error: "Nothing to update." }, { status: 400 });
  }

  const { error } = await gate.supabase.from("studio_profiles").update(patch).eq("id", id);
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;
  const { gate } = auth;

  const raw = await request.json().catch(() => null);
  const parsed = deleteMemberSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid member ID." }, { status: 400 });
  }
  if (parsed.data.id === gate.userId) {
    return Response.json({ error: "You cannot remove your own account." }, { status: 400 });
  }

  // Removing the studio_profiles row revokes Studio access immediately without touching any shared website auth record.
  const { error } = await gate.supabase.from("studio_profiles").delete().eq("id", parsed.data.id);
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ ok: true });
}

async function findAuthUserIdByEmail(
  adminClient: NonNullable<ReturnType<typeof createAdminClient>>,
  email: string,
): Promise<string | null> {
  const listed = await adminClient.auth.admin.listUsers({ page: 1, perPage: 200 });
  const match = listed.data?.users?.find((u) => u.email?.toLowerCase() === email);
  return match?.id ?? null;
}
