import { jobFilesAvailable } from "@/lib/archive/job-files";
import { listPastQuotes, pastQuotesAvailable } from "@/lib/archive/past-quotes";
import { requireStudio } from "@/lib/studio/server-data";

export async function GET() {
  if (!(await requireStudio())) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!pastQuotesAvailable()) return Response.json({ quotes: null, showFiles: false });
  return Response.json({ quotes: listPastQuotes(), showFiles: jobFilesAvailable() });
}
