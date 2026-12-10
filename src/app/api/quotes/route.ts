import { readDesignBody } from "@/lib/files/read-design";
import { issueQuotation } from "@/lib/production/issue-quotation";
import { requireStudio } from "@/lib/studio/server-data";

const STATUSES = new Set(["draft", "sent", "won", "lost", "cancelled"]);

export async function GET(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  const projectId = new URL(request.url).searchParams.get("projectId");
  if (!projectId) return Response.json({ error: "Choose a job first." }, { status: 400 });
  const rpc = await gate.supabase.rpc("studio_list_quotations", {
    p_project_id: projectId,
    p_client_name: null,
    p_mask_prices: !gate.canReadPrices,
  });
  if (!rpc.error && Array.isArray(rpc.data)) {
    return Response.json({ quotes: rpc.data });
  }
  if (!gate.canReadPrices) {
    return Response.json({ quotes: [] });
  }
  const { data, error } = await gate.supabase
    .from("studio_quotations")
    .select("id, ref, revision, status, title, grand_total_cents, pdf_path, issued_at")
    .eq("project_id", projectId)
    .order("issued_at", { ascending: false });
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ quotes: data ?? [] });
}

export async function PATCH(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!gate.canReadPrices) return Response.json({ error: "Only admins and managers can update quotations." }, { status: 403 });
  const body = (await request.json()) as { id?: string; status?: string };
  if (!body.id || !body.status || !STATUSES.has(body.status)) {
    return Response.json({ error: "Choose a status." }, { status: 400 });
  }
  const { error } = await gate.supabase.from("studio_quotations").update({ status: body.status }).eq("id", body.id);
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ ok: true });
}

export async function POST(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!gate.canReadPrices) return Response.json({ error: "Only admins and managers can issue quotation PDFs." }, { status: 403 });
  const body = (await request.json()) as {
    document?: unknown;
    marginPercent?: number;
    jobTitle?: string;
    clientName?: string;
    projectId?: string;
    costing?: unknown;
    sourceKind?: string;
  };
  const design = readDesignBody(body.document);
  if ("error" in design) return Response.json({ error: design.error }, { status: design.status });
  if (!body.projectId) return Response.json({ error: "Open a saved job before issuing a quotation." }, { status: 400 });

  const issued = await issueQuotation({
    gate,
    projectId: body.projectId,
    document: design.document,
    costing: body.costing,
    marginPercent: body.marginPercent,
    jobTitle: body.jobTitle,
    clientName: body.clientName,
    sourceKind: body.sourceKind,
    status: "draft",
  });
  if (!issued.ok) {
    return Response.json({ error: issued.error }, { status: issued.status });
  }

  return new Response(new Uint8Array(issued.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${issued.filename}"`,
      "X-Quote-Ref": issued.ref,
    },
  });
}
