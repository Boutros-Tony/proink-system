import { createClient } from "@/lib/supabase/client";
import { ensureClientsSynced } from "./cloud";
import { getClients } from "./clients";

export const CLIENT_PHOTOS_BUCKET = "studio-client-photos" as const;
export const MAX_CLIENT_PHOTO_BYTES = 20 * 1024 * 1024;

export type PhotoExtractionStatus = "pending" | "extracted" | "verified" | "failed";

export type ClientLocationPhoto = {
  id: string;
  clientId: string;
  locationId: string | null;
  bucket: string;
  path: string;
  filename: string;
  mime: string;
  bytes: number;
  widthPx: number | null;
  heightPx: number | null;
  caption: string;
  extractionStatus: PhotoExtractionStatus;
  extractedData: Record<string, unknown> | null;
  createdAt: string;
};

type PhotoRow = {
  id: string;
  client_id: string;
  location_id: string | null;
  bucket: string | null;
  path: string;
  filename: string | null;
  mime: string | null;
  bytes: number | null;
  width_px: number | null;
  height_px: number | null;
  caption: string | null;
  extraction_status: string | null;
  extracted_data: unknown;
  created_at: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]);

const EXT_TO_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
};

function safeFilename(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80) || "photo.jpg";
}

function inferImageMime(file: File): string | null {
  const raw = file.type.trim().toLowerCase();
  if (raw === "image/jpg") return "image/jpeg";
  if (raw && ALLOWED_MIME.has(raw)) return raw;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_TO_MIME[ext] ?? null;
}

function normalizeStatus(value: string | null | undefined): PhotoExtractionStatus {
  if (value === "extracted" || value === "verified" || value === "failed") return value;
  return "pending";
}

function mapRow(row: PhotoRow): ClientLocationPhoto {
  return {
    id: String(row.id),
    clientId: String(row.client_id),
    locationId: row.location_id ? String(row.location_id) : null,
    bucket: row.bucket || CLIENT_PHOTOS_BUCKET,
    path: String(row.path),
    filename: row.filename?.trim() || row.path.split("/").pop() || "photo",
    mime: row.mime || "image/jpeg",
    bytes: typeof row.bytes === "number" ? row.bytes : 0,
    widthPx: typeof row.width_px === "number" && row.width_px > 0 ? row.width_px : null,
    heightPx: typeof row.height_px === "number" && row.height_px > 0 ? row.height_px : null,
    caption: typeof row.caption === "string" ? row.caption : "",
    extractionStatus: normalizeStatus(row.extraction_status),
    extractedData:
      row.extracted_data && typeof row.extracted_data === "object" && !Array.isArray(row.extracted_data)
        ? (row.extracted_data as Record<string, unknown>)
        : null,
    createdAt: row.created_at || "",
  };
}

/** Build the sb:// link for a client photo so cloud.ts caching & future AI vision tools can resolve it. */
export function clientPhotoLink(photo: Pick<ClientLocationPhoto, "bucket" | "path">) {
  return `sb://${photo.bucket || CLIENT_PHOTOS_BUCKET}/${photo.path}`;
}

/** Best-effort natural image dimensions in the browser (preserves full original bytes without re-encoding). */
async function measureImageDimensions(file: File): Promise<{ widthPx: number; heightPx: number } | null> {
  if (typeof window === "undefined") return null;
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      const dims = bitmap.width > 0 && bitmap.height > 0 ? { widthPx: bitmap.width, heightPx: bitmap.height } : null;
      bitmap.close();
      if (dims) return dims;
    } catch {
      // Fall through to HTMLImageElement for formats where createImageBitmap fails.
    }
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? { widthPx: img.naturalWidth, heightPx: img.naturalHeight } : null);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/** Load all location photos for one client, newest first. */
export async function loadClientPhotos(clientId: string): Promise<ClientLocationPhoto[]> {
  if (!UUID_RE.test(clientId)) return [];
  const supabase = createClient();
  const { data, error } = await supabase
    .from("studio_client_photos")
    .select("id, client_id, location_id, bucket, path, filename, mime, bytes, width_px, height_px, caption, extraction_status, extracted_data, created_at")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as PhotoRow[]).map(mapRow);
}

/** Upload an original-resolution location photo for a client (optionally linked to a location). */
export async function uploadClientPhoto(input: {
  clientId: string;
  clientName?: string;
  locationId?: string | null;
  file: File;
  caption?: string;
}): Promise<ClientLocationPhoto> {
  const mime = inferImageMime(input.file);
  if (!mime) {
    throw new Error(`"${input.file.name}" is not a supported image format (JPG, PNG, WebP, GIF, HEIC).`);
  }
  if (input.file.size > MAX_CLIENT_PHOTO_BYTES) {
    throw new Error(`"${input.file.name}" exceeds the 20 MB photo size limit.`);
  }

  // Ensure the client and any newly created location are already stored in Supabase with valid UUIDs.
  await ensureClientsSynced();
  const resolvedClient =
    getClients().find((item) => item.id === input.clientId) ??
    (input.clientName ? getClients().find((item) => item.name.toLowerCase() === input.clientName!.trim().toLowerCase()) : undefined);
  const clientId = resolvedClient && UUID_RE.test(resolvedClient.id) ? resolvedClient.id : input.clientId;
  if (!UUID_RE.test(clientId)) {
    throw new Error("Could not sync this client before uploading photos.");
  }

  const locationId =
    input.locationId && UUID_RE.test(input.locationId) && (!resolvedClient || resolvedClient.locations.some((loc) => loc.id === input.locationId))
      ? input.locationId
      : null;

  const photoId = crypto.randomUUID();
  const path = `${clientId}/${photoId}-${safeFilename(input.file.name)}`;
  const dims = await measureImageDimensions(input.file);
  const supabase = createClient();

  const { error: uploadError } = await supabase.storage.from(CLIENT_PHOTOS_BUCKET).upload(path, input.file, {
    contentType: mime,
    upsert: false,
  });
  if (uploadError) throw new Error(uploadError.message);

  const { data, error: insertError } = await supabase
    .from("studio_client_photos")
    .insert({
      id: photoId,
      client_id: clientId,
      location_id: locationId,
      bucket: CLIENT_PHOTOS_BUCKET,
      path,
      filename: input.file.name.slice(0, 200),
      mime,
      bytes: input.file.size,
      width_px: dims?.widthPx ?? null,
      height_px: dims?.heightPx ?? null,
      caption: (input.caption ?? "").trim().slice(0, 300),
      extraction_status: "pending",
    })
    .select("id, client_id, location_id, bucket, path, filename, mime, bytes, width_px, height_px, caption, extraction_status, extracted_data, created_at")
    .single();

  if (insertError || !data) {
    // Clean up storage object so no orphaned file remains.
    await supabase.storage.from(CLIENT_PHOTOS_BUCKET).remove([path]).catch(() => undefined);
    throw new Error(insertError?.message ?? "Could not save photo record.");
  }

  return mapRow(data as PhotoRow);
}

/** Update a photo's assigned location or caption. */
export async function updateClientPhoto(
  id: string,
  patch: { locationId?: string | null; caption?: string },
): Promise<ClientLocationPhoto | null> {
  if (!UUID_RE.test(id)) return null;
  if (patch.locationId) {
    await ensureClientsSynced();
  }
  const update: { location_id?: string | null; caption?: string } = {};
  if (patch.locationId !== undefined) {
    update.location_id = patch.locationId && UUID_RE.test(patch.locationId) ? patch.locationId : null;
  }
  if (patch.caption !== undefined) {
    update.caption = patch.caption.trim().slice(0, 300);
  }
  if (Object.keys(update).length === 0) return null;

  const supabase = createClient();
  const { data, error } = await supabase
    .from("studio_client_photos")
    .update(update)
    .eq("id", id)
    .select("id, client_id, location_id, bucket, path, filename, mime, bytes, width_px, height_px, caption, extraction_status, extracted_data, created_at")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapRow(data as PhotoRow) : null;
}

/** Permanently delete a client photo from both Supabase Storage and the database. */
export async function deleteClientPhoto(photo: Pick<ClientLocationPhoto, "id" | "bucket" | "path">): Promise<void> {
  const supabase = createClient();
  const bucket = photo.bucket || CLIENT_PHOTOS_BUCKET;
  if (photo.path) {
    const { error: storageError } = await supabase.storage.from(bucket).remove([photo.path]);
    if (storageError) throw new Error(storageError.message);
  }
  const { error } = await supabase.from("studio_client_photos").delete().eq("id", photo.id);
  if (error) throw new Error(error.message);
}
