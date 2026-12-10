"use client";

import { Eye, X } from "lucide-react";
import { useState } from "react";
import { setLocalPreviewAsTeam } from "@/lib/studio/access";

export async function switchPreviewAsTeam(enabled: boolean) {
  const response = await fetch("/api/preview-role", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ preview: enabled ? "team" : null }),
  });
  if (!response.ok) return false;
  setLocalPreviewAsTeam(enabled);
  window.location.reload();
  return true;
}

/** Slim top bar shown only while Tony previews the workspace as a Team member. */
export function PreviewRoleBanner() {
  const [exiting, setExiting] = useState(false);

  async function exitPreview() {
    if (exiting) return;
    setExiting(true);
    try {
      await switchPreviewAsTeam(false);
    } finally {
      setExiting(false);
    }
  }

  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-between gap-3 border-b border-warn/30 bg-warn-soft px-4 py-1.5 text-xs text-warn"
    >
      <span className="flex min-w-0 items-center gap-2 font-medium">
        <Eye size={14} strokeWidth={2.2} aria-hidden="true" className="shrink-0" />
        <span className="truncate">
          Previewing as <strong>Team</strong> — prices, margins, and quotation totals are hidden (—)
        </span>
      </span>
      <button
        type="button"
        disabled={exiting}
        onClick={() => void exitPreview()}
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-warn/35 bg-panel px-2.5 py-1 text-[11.5px] font-semibold text-ink transition-colors hover:bg-raised disabled:opacity-50"
      >
        <X size={12.5} strokeWidth={2.3} aria-hidden="true" />
        {exiting ? "Switching…" : "Exit preview"}
      </button>
    </div>
  );
}
