import { jobFilesAvailable } from "@/lib/archive/job-files";
import { listPastQuotes, pastQuotesAvailable } from "@/lib/archive/past-quotes";
import { requireStudio } from "@/lib/studio/server-data";

export async function GET() {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!gate.canReadPrices) return Response.json({ error: "Price access required." }, { status: 403 });
  if (!pastQuotesAvailable()) return Response.json({ quotes: null, showFiles: false });
  return Response.json({ quotes: listPastQuotes(), showFiles: jobFilesAvailable() });
}
