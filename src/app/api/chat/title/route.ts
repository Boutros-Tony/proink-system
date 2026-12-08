import type { UIMessage } from "ai";
import { z } from "zod";
import { generateChatTitle } from "@/lib/ai/chat-title";
import { extractTitleSignals, type TitleSignals } from "@/lib/ai/chat-title-context";
import { recordAiRun } from "@/lib/studio/ai-runs";
import { requireStudio } from "@/lib/studio/server-data";

export const maxDuration = 30;

const requestSchema = z.object({
  chatId: z.string().uuid(),
  projectId: z.string().uuid().optional(),
  signals: z
    .object({
      userTexts: z.array(z.string().max(600)).max(2).optional(),
      assistantTexts: z.array(z.string().max(1000)).max(2).optional(),
      filenames: z.array(z.string().max(200)).max(8).optional(),
      clientName: z.string().max(120).optional(),
      partNames: z.array(z.string().max(120)).max(12).optional(),
      mode: z.string().max(40).optional(),
    })
    .optional(),
});

type ProjectJoin = {
  id: string;
  client_name: string | null;
  document: unknown;
};

function readPartNames(document: unknown): string[] {
  if (!document || typeof document !== "object") return [];
  const parts = (document as { parts?: unknown }).parts;
  if (!Array.isArray(parts)) return [];
  return parts
    .flatMap((part) => (part && typeof part === "object" && typeof (part as { name?: unknown }).name === "string" ? [(part as { name: string }).name] : []))
    .slice(0, 10);
}

/** Generate a short, domain-aware title for a chat using a low-cost text model and persist it without changing updated_at. */
export async function POST(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid chat title request." }, { status: 400 });

  const { chatId, signals: clientSignals } = parsed.data;

  const { data: chatRow, error: chatError } = await gate.supabase
    .from("studio_chats")
    .select("id, project_id, mode, messages, studio_projects(id, client_name, document)")
    .eq("id", chatId)
    .maybeSingle();

  if (chatError || !chatRow) {
    return Response.json({ error: "Chat not found." }, { status: 404 });
  }

  const project = (Array.isArray(chatRow.studio_projects) ? chatRow.studio_projects[0] : chatRow.studio_projects) as ProjectJoin | null;
  const projectId = parsed.data.projectId ?? (chatRow.project_id as string);
  const storedMessages = Array.isArray(chatRow.messages) ? (chatRow.messages as UIMessage[]) : [];
  const dbSignals = extractTitleSignals(storedMessages, {
    clientName: project?.client_name ?? undefined,
    partNames: readPartNames(project?.document),
    mode: typeof chatRow.mode === "string" ? chatRow.mode : undefined,
  });

  // Prefer live client signals when provided (avoids any millisecond race with after() persistence),
  // falling back to stored database messages and project metadata.
  const mergedSignals: TitleSignals = {
    userTexts: clientSignals?.userTexts?.length ? clientSignals.userTexts : dbSignals.userTexts,
    assistantTexts: clientSignals?.assistantTexts?.length ? clientSignals.assistantTexts : dbSignals.assistantTexts,
    filenames: [...new Set([...(clientSignals?.filenames ?? []), ...dbSignals.filenames])].slice(0, 8),
    clientName: clientSignals?.clientName?.trim() || dbSignals.clientName,
    partNames: clientSignals?.partNames?.length ? clientSignals.partNames : dbSignals.partNames,
    mode: clientSignals?.mode || dbSignals.mode,
  };

  try {
    const generated = await generateChatTitle(mergedSignals, { abortSignal: request.signal });
    if (!generated) {
      return Response.json({ title: null });
    }

    // Update both studio_chats.title and studio_projects.title without touching updated_at or messages.
    // studio_chats_z_refresh_search automatically re-indexes search_tsv on title change.
    const [chatUpdate, projectUpdate] = await Promise.all([
      gate.supabase.from("studio_chats").update({ title: generated.title }).eq("id", chatId),
      gate.supabase.from("studio_projects").update({ title: generated.title }).eq("id", projectId),
    ]);

    if (chatUpdate.error) {
      console.error("Could not save generated chat title", chatUpdate.error.message);
      return Response.json({ error: "Could not save title." }, { status: 500 });
    }
    if (projectUpdate.error) {
      console.error("Could not sync project title", projectUpdate.error.message);
    }

    await recordAiRun(gate, {
      noteId: generated.spend?.id,
      chatId,
      projectId,
      feature: "title",
      model: generated.model,
      usage: generated.usage,
    });

    return Response.json({
      title: generated.title,
      ...(generated.spend ? { spend: generated.spend } : {}),
    });
  } catch (error) {
    console.error("Chat title generation failed", error);
    return Response.json({ error: "Title generation failed." }, { status: 502 });
  }
}
