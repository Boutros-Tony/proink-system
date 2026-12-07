import { z } from "zod";
import {
  LESSON_CATEGORIES,
  LESSON_SCOPES,
  LESSON_STATUSES,
  listAllLessons,
  saveLessonRecord,
} from "@/lib/studio/memory";
import { requireStudio } from "@/lib/studio/server-data";

const createSchema = z.object({
  scope: z.enum(LESSON_SCOPES).default("shop"),
  category: z.enum(LESSON_CATEGORIES).default("general"),
  clientId: z.string().nullable().optional(),
  clientName: z.string().max(120).optional(),
  mistake: z.string().max(400).optional(),
  rule: z.string().min(6).max(500),
  status: z.enum(LESSON_STATUSES).default("active"),
});

const patchSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(LESSON_STATUSES).optional(),
  scope: z.enum(LESSON_SCOPES).optional(),
  category: z.enum(LESSON_CATEGORIES).optional(),
  clientId: z.string().uuid().nullable().optional(),
  clientName: z.string().max(120).optional(),
  mistake: z.string().max(400).optional(),
  rule: z.string().min(6).max(500).optional(),
});

export async function GET() {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  const [lessons, clientsRes] = await Promise.all([
    listAllLessons(gate),
    gate.supabase.from("studio_clients").select("id, name").order("name"),
  ]);
  const clients = (clientsRes.data ?? []).map((c) => ({ id: String(c.id), name: String(c.name) }));
  return Response.json({ lessons, clients });
}

export async function POST(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  const raw = await request.json().catch(() => null);
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: "Provide a clear lesson rule (at least 6 characters)." }, { status: 400 });
  }
  const saved = await saveLessonRecord(gate, {
    ...parsed.data,
    source: "manual",
  });
  if (!saved.ok) return Response.json({ error: saved.error }, { status: 400 });
  return Response.json({ lesson: saved.lesson, duplicate: Boolean(saved.duplicate) });
}

export async function PATCH(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  const raw = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: "Invalid lesson update." }, { status: 400 });
  }
  const { id, ...fields } = parsed.data;
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (fields.status !== undefined) update.status = fields.status;
  if (fields.scope !== undefined) {
    update.scope = fields.scope;
    if (fields.scope === "shop") {
      update.client_id = null;
      update.client_name = "";
    }
  }
  if (fields.category !== undefined) update.category = fields.category;
  if (fields.clientId !== undefined && fields.scope !== "shop") update.client_id = fields.clientId;
  if (fields.clientName !== undefined && fields.scope !== "shop") update.client_name = fields.clientName.trim();
  if (fields.mistake !== undefined) update.mistake = fields.mistake.trim();
  if (fields.rule !== undefined) update.rule = fields.rule.trim();

  const { data, error } = await gate.supabase
    .from("studio_lessons")
    .update(update)
    .eq("id", id)
    .select("*")
    .maybeSingle();

  if (error || !data) return Response.json({ error: error?.message ?? "Could not update lesson." }, { status: 400 });
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  const urlId = new URL(request.url).searchParams.get("id");
  const body = urlId ? null : ((await request.json().catch(() => null)) as { id?: string } | null);
  const id = urlId || body?.id;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    return Response.json({ error: "Missing lesson id." }, { status: 400 });
  }
  const { error } = await gate.supabase.from("studio_lessons").delete().eq("id", id);
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ ok: true });
}
