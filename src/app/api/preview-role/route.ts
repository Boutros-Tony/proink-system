import { cookies } from "next/headers";
import { PREVIEW_ROLE_COOKIE, canPreviewAsTeam } from "@/lib/studio/permissions";
import { requireStudio } from "@/lib/studio/server-data";

export async function POST(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!canPreviewAsTeam(gate.realRole, gate.email)) {
    return Response.json({ error: "Preview mode is not available for this account." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { preview?: string | null } | null;
  const preview = body?.preview === "team" ? "team" : null;
  const cookieStore = await cookies();
  if (preview === "team") {
    cookieStore.set(PREVIEW_ROLE_COOKIE, "team", {
      path: "/",
      sameSite: "lax",
      httpOnly: false,
      maxAge: 60 * 60 * 12,
    });
  } else {
    cookieStore.delete(PREVIEW_ROLE_COOKIE);
  }
  return Response.json({ previewingAsTeam: preview === "team" });
}
