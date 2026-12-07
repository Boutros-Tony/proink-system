/** Buckets a chat may read back. Any other name in an sb:// link is refused. */
const STUDIO_FILE_BUCKETS = new Set(["studio-attachments", "studio-simulations", "studio-client-photos"]);

/** A stored file larger than this is not loaded into the model request. */
export const MAX_STORED_FILE_BYTES = 12_000_000;

export type StudioFileBucket = "studio-attachments" | "studio-simulations" | "studio-client-photos";

/** An sb:// link for one of the studio buckets. Anything else is refused. */
export function readStoredFileLink(url: string): { bucket: StudioFileBucket; path: string } | null {
  const match = /^sb:\/\/([^/]+)\/(.+)$/.exec(url);
  if (!match || !STUDIO_FILE_BUCKETS.has(match[1])) return null;
  return { bucket: match[1] as StudioFileBucket, path: match[2] };
}

/**
 * 400 when the file itself is missing or too big, so the user can attach it again.
 * 502 when storage failed. Null means the bytes are safe to read.
 */
export function storedFileFailure(result: { error: unknown; bytes: number | null }): 400 | 502 | null {
  if (result.error) {
    const status = readStatus(result.error);
    if (status != null && status >= 400 && status < 500) return 400;
    return 502;
  }
  if (result.bytes == null || result.bytes > MAX_STORED_FILE_BYTES) return 400;
  return null;
}

function readStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const record = error as { status?: unknown; statusCode?: unknown };
  if (typeof record.status === "number" && Number.isFinite(record.status)) return record.status;
  if (typeof record.statusCode === "number" && Number.isFinite(record.statusCode)) return record.statusCode;
  if (typeof record.statusCode === "string" && record.statusCode.trim()) {
    const parsed = Number(record.statusCode);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}
