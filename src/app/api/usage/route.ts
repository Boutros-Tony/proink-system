import {
  DEFAULT_HELPER_MODEL,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_STUDIO_MODEL,
  DEFAULT_STUDIO_PROVIDER,
  DEFAULT_TITLE_MODEL,
  modelDisplayName,
} from "@/lib/ai/models";
import { featureLabel } from "@/lib/ai/spend";
import type {
  ChatSpendRow,
  ChatUsageSummary,
  FeatureSpendRow,
  ModelSpendRow,
  UsageRange,
  UsageSummary,
  UserSpendRow,
} from "@/lib/studio/ai-spend";
import { requireStudio } from "@/lib/studio/server-data";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RunRow = {
  chat_id: string | null;
  project_id: string | null;
  user_id: string | null;
  mode: string | null;
  feature: string | null;
  model: string | null;
  input_tokens: number | null;
  cached_input_tokens: number | null;
  output_tokens: number | null;
  reasoning_tokens: number | null;
  images: number | null;
  cost_mills: number | null;
  created_at: string;
};

function parseRange(raw: string | null): UsageRange {
  if (raw === "today" || raw === "7d" || raw === "30d" || raw === "month" || raw === "all") return raw;
  return "30d";
}

function normalizedFeature(row: RunRow): string {
  const raw = (row.feature || row.mode || "chat").trim();
  if (!raw || raw === "call") return "chat";
  return raw;
}

function aggregateFeaturesAndModels(rows: RunRow[]) {
  const featureMap = new Map<string, FeatureSpendRow>();
  const modelMap = new Map<string, ModelSpendRow>();
  let totalMills = 0;
  let calls = 0;
  let images = 0;
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;

  for (const row of rows) {
    const mills = Math.max(0, Number(row.cost_mills ?? 0));
    const inTok = Math.max(0, Number(row.input_tokens ?? 0));
    const cacheTok = Math.max(0, Number(row.cached_input_tokens ?? 0));
    const outTok = Math.max(0, Number(row.output_tokens ?? 0));
    const reasonTok = Math.max(0, Number(row.reasoning_tokens ?? 0));
    const imgCount = Math.max(0, Number(row.images ?? 0));
    const feat = normalizedFeature(row);
    const model = (row.model || DEFAULT_STUDIO_MODEL).trim();

    totalMills += mills;
    calls += 1;
    images += imgCount;
    inputTokens += inTok;
    cachedInputTokens += cacheTok;
    outputTokens += outTok;
    reasoningTokens += reasonTok;

    const existingFeature = featureMap.get(feat);
    if (existingFeature) {
      existingFeature.mills += mills;
      existingFeature.calls += 1;
      existingFeature.images += imgCount;
      existingFeature.inputTokens += inTok;
      existingFeature.cachedInputTokens += cacheTok;
      existingFeature.outputTokens += outTok;
      existingFeature.reasoningTokens += reasonTok;
    } else {
      featureMap.set(feat, {
        feature: feat,
        label: featureLabel(feat),
        mills,
        calls: 1,
        images: imgCount,
        inputTokens: inTok,
        cachedInputTokens: cacheTok,
        outputTokens: outTok,
        reasoningTokens: reasonTok,
      });
    }

    const existingModel = modelMap.get(model);
    if (existingModel) {
      existingModel.mills += mills;
      existingModel.calls += 1;
      existingModel.images += imgCount;
      existingModel.inputTokens += inTok;
      existingModel.cachedInputTokens += cacheTok;
      existingModel.outputTokens += outTok;
    } else {
      modelMap.set(model, {
        model,
        label: modelDisplayName(model),
        mills,
        calls: 1,
        images: imgCount,
        inputTokens: inTok,
        cachedInputTokens: cacheTok,
        outputTokens: outTok,
      });
    }
  }

  const byFeature = [...featureMap.values()].sort((a, b) => b.mills - a.mills || b.calls - a.calls);
  const byModel = [...modelMap.values()].sort((a, b) => b.mills - a.mills || b.calls - a.calls);

  return {
    totalMills,
    calls,
    images,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningTokens,
    byFeature,
    byModel,
  };
}

function startBoundaries(now: Date, tzOffsetMinutes: number) {
  // Shift to user's local clock to find local midnight and local 1st of month, then shift back to UTC.
  const shifted = new Date(now.getTime() - tzOffsetMinutes * 60_000);
  const localDayStart = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) + tzOffsetMinutes * 60_000;
  const localMonthStart = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) + tzOffsetMinutes * 60_000;
  const sevenDaysAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const thirtyDaysAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  return { localDayStart, localMonthStart, sevenDaysAgo, thirtyDaysAgo };
}

export async function GET(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });

  const url = new URL(request.url);
  const chatIdParam = url.searchParams.get("chatId");
  const personalOnly = !gate.canReadPrices;

  // Single-conversation usage breakdown for the chat composer popover.
  if (chatIdParam) {
    if (!UUID_RE.test(chatIdParam)) {
      return Response.json({ error: "Invalid chatId." }, { status: 400 });
    }
    let query = gate.supabase
      .from("studio_ai_runs")
      .select("chat_id, project_id, user_id, mode, feature, model, input_tokens, cached_input_tokens, output_tokens, reasoning_tokens, images, cost_mills, created_at")
      .eq("chat_id", chatIdParam)
      .eq("provider", DEFAULT_STUDIO_PROVIDER)
      .eq("counted", true);
    if (personalOnly) query = query.eq("user_id", gate.userId);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .limit(2000);

    if (error) {
      return Response.json({ error: error.message }, { status: 500 });
    }

    const agg = aggregateFeaturesAndModels((data ?? []) as RunRow[]);
    const payload: ChatUsageSummary = {
      chatId: chatIdParam,
      ...agg,
    };
    return Response.json(payload);
  }

  // Overall Google Gemini spend dashboard for the Usage screen.
  const range = parseRange(url.searchParams.get("range"));
  const rawTz = Number(url.searchParams.get("tz"));
  const tzOffsetMinutes = Number.isFinite(rawTz) && Math.abs(rawTz) <= 840 ? rawTz : 0;

  let runsQuery = gate.supabase
    .from("studio_ai_runs")
    .select("chat_id, project_id, user_id, mode, feature, model, input_tokens, cached_input_tokens, output_tokens, reasoning_tokens, images, cost_mills, created_at")
    .eq("provider", DEFAULT_STUDIO_PROVIDER)
    .eq("counted", true);
  if (personalOnly) runsQuery = runsQuery.eq("user_id", gate.userId);
  const { data, error } = await runsQuery
    .order("created_at", { ascending: false })
    .limit(10000);

  if (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }

  const allRows = (data ?? []) as RunRow[];
  const now = new Date();
  const { localDayStart, localMonthStart, sevenDaysAgo, thirtyDaysAgo } = startBoundaries(now, tzOffsetMinutes);

  const rangeStart =
    range === "today"
      ? localDayStart
      : range === "7d"
        ? sevenDaysAgo
        : range === "30d"
          ? thirtyDaysAgo
          : range === "month"
            ? localMonthStart
            : 0;

  let todayMills = 0;
  let monthMills = 0;
  let allTimeMills = 0;
  const rangeRows: RunRow[] = [];

  for (const row of allRows) {
    const mills = Math.max(0, Number(row.cost_mills ?? 0));
    const ts = Date.parse(row.created_at);
    allTimeMills += mills;
    if (Number.isFinite(ts)) {
      if (ts >= localDayStart) todayMills += mills;
      if (ts >= localMonthStart) monthMills += mills;
      if (range === "all" || ts >= rangeStart) rangeRows.push(row);
    } else if (range === "all") {
      rangeRows.push(row);
    }
  }

  const agg = aggregateFeaturesAndModels(rangeRows);

  // Group by chat & by user inside the selected range.
  const chatAgg = new Map<string, { mills: number; calls: number; images: number; lastUsedAt: string }>();
  const userAgg = new Map<string, { mills: number; calls: number }>();

  for (const row of rangeRows) {
    const mills = Math.max(0, Number(row.cost_mills ?? 0));
    const imgCount = Math.max(0, Number(row.images ?? 0));
    if (row.chat_id) {
      const prev = chatAgg.get(row.chat_id);
      if (prev) {
        prev.mills += mills;
        prev.calls += 1;
        prev.images += imgCount;
        if (row.created_at > prev.lastUsedAt) prev.lastUsedAt = row.created_at;
      } else {
        chatAgg.set(row.chat_id, { mills, calls: 1, images: imgCount, lastUsedAt: row.created_at });
      }
    }
    if (row.user_id) {
      const prev = userAgg.get(row.user_id);
      if (prev) {
        prev.mills += mills;
        prev.calls += 1;
      } else {
        userAgg.set(row.user_id, { mills, calls: 1 });
      }
    }
  }

  const topChatEntries = [...chatAgg.entries()]
    .sort((a, b) => b[1].mills - a[1].mills || b[1].calls - a[1].calls)
    .slice(0, 20);
  const topChatIds = topChatEntries.map(([id]) => id);
  const userIds = [...userAgg.keys()];

  const [chatsMeta, profilesMeta] = await Promise.all([
    topChatIds.length > 0
      ? gate.supabase
          .from("studio_chats")
          .select("id, title, studio_projects(title, client_name)")
          .in("id", topChatIds)
      : Promise.resolve({ data: [], error: null }),
    userIds.length > 0
      ? gate.supabase.from("studio_profiles").select("id, full_name").in("id", userIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  type ChatMetaRow = {
    id: string;
    title: string | null;
    studio_projects: { title?: string | null; client_name?: string | null } | Array<{ title?: string | null; client_name?: string | null }> | null;
  };
  const chatMetaById = new Map<string, { title: string; clientName: string }>();
  for (const row of (chatsMeta.data ?? []) as ChatMetaRow[]) {
    const project = Array.isArray(row.studio_projects) ? row.studio_projects[0] : row.studio_projects;
    const title = (row.title || project?.title || "Untitled chat").trim();
    const clientName = (project?.client_name || "").trim();
    chatMetaById.set(row.id, { title, clientName });
  }

  const userNameById = new Map<string, string>();
  for (const row of (profilesMeta.data ?? []) as Array<{ id: string; full_name?: string | null }>) {
    userNameById.set(row.id, (row.full_name || "Team member").trim());
  }

  const byChat: ChatSpendRow[] = topChatEntries.map(([chatId, stats]) => {
    const meta = chatMetaById.get(chatId);
    return {
      chatId,
      title: meta?.title ?? "Deleted chat",
      clientName: meta?.clientName ?? "",
      mills: stats.mills,
      calls: stats.calls,
      images: stats.images,
      lastUsedAt: stats.lastUsedAt,
    };
  });

  const byUser: UserSpendRow[] = [...userAgg.entries()]
    .map(([userId, stats]) => ({
      userId,
      name: userNameById.get(userId) ?? "Team member",
      mills: stats.mills,
      calls: stats.calls,
    }))
    .sort((a, b) => b.mills - a.mills || b.calls - a.calls);

  const summary: UsageSummary = {
    range,
    personalOnly,
    googleReady: Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY),
    activeModels: {
      studio: DEFAULT_STUDIO_MODEL,
      image: DEFAULT_IMAGE_MODEL,
      helper: DEFAULT_HELPER_MODEL,
      title: DEFAULT_TITLE_MODEL,
    },
    headline: {
      todayMills,
      monthMills,
      allTimeMills,
      rangeMills: agg.totalMills,
      rangeCalls: agg.calls,
      rangeImages: agg.images,
      rangeInputTokens: agg.inputTokens,
      rangeCachedInputTokens: agg.cachedInputTokens,
      rangeOutputTokens: agg.outputTokens,
      rangeReasoningTokens: agg.reasoningTokens,
    },
    byFeature: agg.byFeature,
    byModel: agg.byModel,
    byChat,
    byUser,
  };

  return Response.json(summary);
}
