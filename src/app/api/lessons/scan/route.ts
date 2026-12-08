import type { UIMessage } from "ai";
import { extractLessonsFromChat, hasCorrectionSignal, pickFastLessonModel } from "@/lib/ai/learn-lessons";
import { recordAiRun } from "@/lib/studio/ai-runs";
import { listAllLessons, saveLessonRecord, type StudioLesson } from "@/lib/studio/memory";
import { requireStudio } from "@/lib/studio/server-data";

export const maxDuration = 300;

type ChatScanRow = {
  id: string;
  project_id: string | null;
  title: string | null;
  messages: unknown;
  updated_at: string | null;
  studio_projects:
    | { title?: string | null; client_id?: string | null; client_name?: string | null }
    | Array<{ title?: string | null; client_id?: string | null; client_name?: string | null }>
    | null;
};

function projectOf(row: ChatScanRow) {
  if (!row.studio_projects) return null;
  return Array.isArray(row.studio_projects) ? (row.studio_projects[0] ?? null) : row.studio_projects;
}

/** Check how many old chats are eligible to scan for mistakes/lessons. */
export async function GET() {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });

  const [chatsRes, lessonsRes] = await Promise.all([
    gate.supabase.from("studio_chats").select("id, messages").order("updated_at", { ascending: false }).limit(200),
    gate.supabase.from("studio_lessons").select("source_chat_id").not("source_chat_id", "is", null),
  ]);

  const learnedChatIds = new Set((lessonsRes.data ?? []).map((r) => String(r.source_chat_id)));
  let totalChats = 0;
  let candidateChats = 0;
  let unlearnedCandidates = 0;

  for (const row of chatsRes.data ?? []) {
    const msgs = Array.isArray(row.messages) ? (row.messages as UIMessage[]) : [];
    if (msgs.length === 0) continue;
    totalChats += 1;
    if (hasCorrectionSignal(msgs)) {
      candidateChats += 1;
      if (!learnedChatIds.has(String(row.id))) unlearnedCandidates += 1;
    }
  }

  const picked = pickFastLessonModel();
  return Response.json({
    totalChats,
    candidateChats,
    unlearnedCandidates,
    modelReady: picked !== null,
    modelLabel: picked?.label ?? null,
  });
}

/**
 * Scan a batch of past chats and extract candidate mistakes/lessons as draft rows in studio_lessons.
 * Runs in bounded batches so large chat histories stay fast and never time out.
 */
export async function POST(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  const studioGate = gate;

  const picked = pickFastLessonModel();
  if (!picked) {
    return Response.json({ error: "No AI provider key is configured on the server to scan chats." }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    skipChatIds?: string[];
    batchSize?: number;
    resetBackfillDrafts?: boolean;
  };
  if (body.resetBackfillDrafts) {
    await studioGate.supabase
      .from("studio_lessons")
      .delete()
      .eq("status", "draft")
      .eq("source", "backfill");
  }
  const batchSize = Math.min(Math.max(Number(body.batchSize) || 10, 1), 20);
  const skipSet = new Set(
    body.resetBackfillDrafts
      ? []
      : Array.isArray(body.skipChatIds)
        ? body.skipChatIds.filter((id): id is string => typeof id === "string")
        : [],
  );

  const [chatsRes, existingLessons] = await Promise.all([
    gate.supabase
      .from("studio_chats")
      .select("id, project_id, title, messages, updated_at, studio_projects(title, client_id, client_name)")
      .order("updated_at", { ascending: false })
      .limit(200),
    listAllLessons(gate),
  ]);

  if (chatsRes.error) {
    return Response.json({ error: chatsRes.error.message }, { status: 400 });
  }

  for (const lesson of existingLessons) {
    if (lesson.sourceChatId) skipSet.add(lesson.sourceChatId);
  }

  const candidates: Array<{
    chatId: string;
    projectId: string | null;
    title: string;
    clientId: string | null;
    clientName: string;
    messages: UIMessage[];
  }> = [];

  for (const row of (chatsRes.data ?? []) as ChatScanRow[]) {
    const id = String(row.id);
    if (skipSet.has(id)) continue;
    const msgs = Array.isArray(row.messages) ? (row.messages as UIMessage[]) : [];
    if (!hasCorrectionSignal(msgs)) continue;
    const proj = projectOf(row);
    candidates.push({
      chatId: id,
      projectId: typeof row.project_id === "string" ? row.project_id : null,
      title: String(row.title || proj?.title || "Studio chat"),
      clientId: typeof proj?.client_id === "string" ? proj.client_id : null,
      clientName: typeof proj?.client_name === "string" ? proj.client_name : "",
      messages: msgs,
    });
  }

  const batch = candidates.slice(0, batchSize);
  const remaining = Math.max(0, candidates.length - batch.length);
  const runningLessons: StudioLesson[] = [...existingLessons];
  const created: StudioLesson[] = [];
  const scannedChatIds: string[] = [];
  let totalSpendMills = 0;

  // Process up to 3 chats concurrently for speed while keeping rate limits gentle.
  const CONCURRENCY = 3;
  let cursor = 0;
  async function worker() {
    while (cursor < batch.length) {
      const idx = cursor;
      cursor += 1;
      const item = batch[idx];
      scannedChatIds.push(item.chatId);
      const extracted = await extractLessonsFromChat({
        title: item.title,
        clientName: item.clientName,
        messages: item.messages,
        existingLessons: runningLessons,
        onUsage: async ({ model, usage }) => {
          totalSpendMills += await recordAiRun(studioGate, {
            chatId: item.chatId,
            projectId: item.projectId,
            feature: "lessons_scan",
            model,
            usage,
          });
        },
      });
      for (const lesson of extracted) {
        const saved = await saveLessonRecord(studioGate, {
          scope: lesson.scope,
          clientId:
            lesson.scope === "client" && lesson.clientName.toLowerCase() === item.clientName.toLowerCase()
              ? item.clientId
              : null,
          clientName: lesson.clientName,
          category: lesson.category,
          mistake: lesson.mistake,
          rule: lesson.rule,
          status: "draft",
          source: "backfill",
          sourceChatId: item.chatId,
        });
        if (saved.ok && !saved.duplicate) {
          created.push(saved.lesson);
          runningLessons.unshift(saved.lesson);
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, () => worker()));

  return Response.json({
    scanned: scannedChatIds.length,
    scannedChatIds,
    created: created.length,
    remaining,
    drafts: created,
    modelLabel: picked.label,
    spendMills: totalSpendMills,
  });
}
