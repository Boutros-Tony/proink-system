import { redirect } from "next/navigation";
import { PastQuotesSettings } from "@/components/settings/past-quotes-settings";
import { jobFilesAvailable } from "@/lib/archive/job-files";
import { listPastQuotes, pastQuotesAvailable } from "@/lib/archive/past-quotes";
import { requireStudio } from "@/lib/studio/server-data";

export default async function PastQuotesPage() {
  const gate = await requireStudio();
  if (!gate) redirect("/login");
  if (!gate.canReadPrices) redirect("/settings/account");
  if (!pastQuotesAvailable()) return <PastQuotesSettings quotes={null} />;
  return <PastQuotesSettings quotes={listPastQuotes()} showFiles={jobFilesAvailable()} />;
}
