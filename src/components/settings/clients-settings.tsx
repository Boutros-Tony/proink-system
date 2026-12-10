"use client";

import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  File as FileIcon,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  ImagePlus,
  MapPin,
  Percent,
  Plus,
  Search,
  Trash2,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { BrandMark } from "@/components/workspace/brand";
import { QuotePaper } from "@/components/workspace/preview";
import { formatPrice, PRICE_DASH } from "@/lib/studio/permissions";
import { useCanReadPrices } from "@/lib/studio/use-access";
import { loadClientFiles, resolveClientFileUrl, type ClientFileEntry } from "@/lib/studio/client-files";
import {
  clientPhotoLink,
  deleteClientPhoto,
  loadClientPhotos,
  updateClientPhoto,
  uploadClientPhoto,
  type ClientLocationPhoto,
} from "@/lib/studio/client-photos";
import {
  DEFAULT_CLIENT_MARGIN,
  addClient,
  clampClientMargin,
  findClientByName,
  getClients,
  getServerClients,
  newId,
  removeClient,
  renameClient,
  subscribeClients,
  updateClient,
  type Client,
  type ClientContact,
  type ClientLocation,
} from "@/lib/studio/clients";
import { preloadAttachmentUrls, resolveAttachmentUrl } from "@/lib/studio/cloud";

// --- What the copy buttons put on the clipboard ----------------------------------------------

function sizeText(location: ClientLocation) {
  const { widthMm, heightMm, depthMm } = location;
  if (!widthMm && !heightMm && !depthMm) return "";
  return `Width ${widthMm} × Height ${heightMm} × Depth ${depthMm} mm`;
}

function locationLabel(location: ClientLocation) {
  return [location.place, location.spot].filter(Boolean).join(" · ") || "Unnamed location";
}

function locationText(location: ClientLocation) {
  const head = [location.place, location.spot].filter(Boolean).join(" · ");
  const note = location.notes.trim() ? `Notes: ${location.notes.trim()}` : "";
  return [head, sizeText(location), note].filter(Boolean).join("\n");
}

function photoToFileEntry(photo: ClientLocationPhoto, locations: ClientLocation[]): ClientFileEntry {
  const loc = photo.locationId ? locations.find((item) => item.id === photo.locationId) : undefined;
  const detail = [loc ? locationLabel(loc) : "Unassigned location", photo.caption.trim()].filter(Boolean).join(" — ");
  return {
    id: `locphoto:${photo.id}`,
    kind: "location_photo",
    name: photo.filename,
    bucket: photo.bucket,
    path: photo.path,
    mime: photo.mime,
    bytes: photo.bytes || null,
    projectTitle: detail,
    date: photo.createdAt,
  };
}

function CopyButton({ text, label, compact = false }: { text: string; label: string; compact?: boolean }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1400);
    } catch {
      // The browser blocked the clipboard. Nothing to do.
    }
  }
  return (
    <button
      type="button"
      onClick={() => void copy()}
      disabled={!text.trim()}
      title={label}
      aria-label={label}
      className={`flex items-center gap-1.5 rounded-md text-xs transition-colors hover:bg-raised hover:text-ink disabled:pointer-events-none disabled:opacity-40 ${done ? "text-success" : "text-muted"} ${compact ? "h-7 w-7 justify-center" : "px-2 py-1.5"}`}
    >
      {done ? <Check size={14} strokeWidth={2.5} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {compact ? null : done ? "Copied" : label}
    </button>
  );
}

// --- Small inputs ------------------------------------------------------------------------------

const CELL = "w-full rounded-md border border-transparent bg-transparent px-2 py-1.5 text-[13px] outline-none transition-colors placeholder:text-subtle hover:bg-raised focus:border-line-strong focus:bg-raised";

function TextCell({ value, onCommit, label, placeholder, type = "text", copy = false }: { value: string; onCommit: (value: string) => void; label: string; placeholder: string; type?: string; copy?: boolean }) {
  return (
    <span className="relative block min-w-0">
      <input
        key={value}
        type={type}
        defaultValue={value}
        aria-label={label}
        placeholder={placeholder}
        maxLength={160}
        onBlur={(event) => {
          if (event.currentTarget.value !== value) onCommit(event.currentTarget.value.trim());
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        className={`${CELL} ${copy ? "pr-8" : ""}`}
      />
      {copy ? (
        <span className="absolute top-1/2 right-0.5 -translate-y-1/2">
          <CopyButton compact text={value} label={`Copy ${label.toLowerCase()}`} />
        </span>
      ) : null}
    </span>
  );
}

function SizeCell({ value, onCommit, label }: { value: number; onCommit: (value: number) => void; label: string }) {
  return (
    <input
      key={value}
      defaultValue={value ? String(value) : ""}
      inputMode="numeric"
      aria-label={label}
      placeholder={label}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => {
        const next = Math.round(Number(event.currentTarget.value));
        if (Number.isFinite(next) && next >= 0 && next !== value) onCommit(next);
        else event.currentTarget.value = value ? String(value) : "";
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      className={`${CELL} text-right font-mono`}
    />
  );
}

function PhotoThumb({
  photo,
  className = "h-full w-full object-cover",
}: {
  photo: ClientLocationPhoto;
  className?: string;
}) {
  const link = clientPhotoLink(photo);
  const [resolved, setResolved] = useState<{ link: string; url: string | null } | null>(null);
  const [imgBroken, setImgBroken] = useState(false);

  useEffect(() => {
    let live = true;
    void resolveAttachmentUrl(link).then((url) => {
      if (live) {
        setResolved({ link, url });
        setImgBroken(false);
      }
    });
    return () => {
      live = false;
    };
  }, [link]);

  const url = resolved?.link === link ? resolved.url : null;
  if (!url || imgBroken) {
    return (
      <span className="flex h-full w-full items-center justify-center bg-raised/70 text-subtle">
        <ImageIcon size={16} strokeWidth={1.75} aria-hidden="true" />
      </span>
    );
  }
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={url}
      alt={photo.caption || photo.filename}
      loading="lazy"
      onError={() => setImgBroken(true)}
      className={className}
    />
  );
}

// --- One client, opened ----------------------------------------------------------------------

function ClientDetail({
  client,
  onOpenQuotation,
}: {
  client: Client;
  onOpenQuotation?: (chatId: string) => void;
}) {
  const [photosState, setPhotosState] = useState<{
    clientId: string;
    status: "ready" | "error";
    items: ClientLocationPhoto[];
  } | null>(null);
  const [photoFilter, setPhotoFilter] = useState<string>("all");
  const [uploadingTarget, setUploadingTarget] = useState<{ locationId: string | null; done: number; total: number } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);
  const [photoPreview, setPhotoPreview] = useState<{ entries: ClientFileEntry[]; index: number } | null>(null);
  const [photosVersion, setPhotosVersion] = useState(0);
  const bulkFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    void loadClientPhotos(client.id)
      .then((items) => {
        if (!live) return;
        setPhotosState({ clientId: client.id, status: "ready", items });
        if (items.length > 0) {
          void preloadAttachmentUrls(items.map((item) => clientPhotoLink(item)));
        }
      })
      .catch(() => {
        if (live) setPhotosState({ clientId: client.id, status: "error", items: [] });
      });
    return () => {
      live = false;
    };
  }, [client.id]);

  const photosLoading = photosState?.clientId !== client.id;
  const photosError = photosState?.clientId === client.id && photosState.status === "error";
  const photos = useMemo(
    () => (photosState?.clientId === client.id ? photosState.items : []),
    [photosState, client.id],
  );

  const photosByLocation = useMemo(() => {
    const map = new Map<string, ClientLocationPhoto[]>();
    for (const photo of photos) {
      if (!photo.locationId) continue;
      const list = map.get(photo.locationId) ?? [];
      list.push(photo);
      map.set(photo.locationId, list);
    }
    return map;
  }, [photos]);

  const unassignedCount = useMemo(() => photos.filter((photo) => !photo.locationId).length, [photos]);
  const activePhotoFilter =
    photoFilter === "all" || photoFilter === "unassigned" || client.locations.some((loc) => loc.id === photoFilter)
      ? photoFilter
      : "all";

  const visiblePhotos = useMemo(() => {
    if (activePhotoFilter === "unassigned") return photos.filter((photo) => !photo.locationId);
    if (activePhotoFilter !== "all") return photos.filter((photo) => photo.locationId === activePhotoFilter);
    return photos;
  }, [photos, activePhotoFilter]);

  function change(next: (current: Client) => Client) {
    updateClient(client.id, next);
  }

  function editContact(id: string, patch: Partial<ClientContact>) {
    change((current) => ({ ...current, contacts: current.contacts.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  }

  function editLocation(id: string, patch: Partial<ClientLocation>) {
    change((current) => ({ ...current, locations: current.locations.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  }

  function removeLocation(locationId: string) {
    change((current) => ({ ...current, locations: current.locations.filter((item) => item.id !== locationId) }));
    // Removing a location unlinks its photos on the server (ON DELETE SET NULL); mirror immediately in UI.
    setPhotosState((prev) =>
      prev && prev.clientId === client.id
        ? { ...prev, items: prev.items.map((item) => (item.locationId === locationId ? { ...item, locationId: null } : item)) }
        : prev,
    );
    setPhotosVersion((v) => v + 1);
  }

  async function handleUploadFiles(fileList: File[], locationId: string | null) {
    const picked = fileList.filter((file) => file.size > 0);
    if (picked.length === 0 || uploadingTarget) return;
    setUploadError(null);
    setUploadingTarget({ locationId, done: 0, total: picked.length });
    const uploaded: ClientLocationPhoto[] = [];
    const errors: string[] = [];

    for (let i = 0; i < picked.length; i += 1) {
      try {
        const created = await uploadClientPhoto({
          clientId: client.id,
          clientName: client.name,
          locationId,
          file: picked[i],
        });
        uploaded.push(created);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to upload "${picked[i].name}".`);
      }
      setUploadingTarget({ locationId, done: i + 1, total: picked.length });
    }

    if (uploaded.length > 0) {
      void preloadAttachmentUrls(uploaded.map((item) => clientPhotoLink(item)));
      setPhotosState((prev) => {
        const existing = prev && prev.clientId === client.id ? prev.items : [];
        return { clientId: client.id, status: "ready", items: [...uploaded.reverse(), ...existing] };
      });
      setPhotosVersion((v) => v + 1);
    }
    if (errors.length > 0) {
      setUploadError(errors.length === 1 ? errors[0] : `${errors.length} photos failed: ${errors[0]}`);
    }
    setUploadingTarget(null);
  }

  async function handleAssignPhoto(photo: ClientLocationPhoto, nextLocationId: string | null) {
    setUploadError(null);
    const previous = photo.locationId;
    setPhotosState((prev) =>
      prev && prev.clientId === client.id
        ? { ...prev, items: prev.items.map((item) => (item.id === photo.id ? { ...item, locationId: nextLocationId } : item)) }
        : prev,
    );
    try {
      await updateClientPhoto(photo.id, { locationId: nextLocationId });
      setPhotosVersion((v) => v + 1);
    } catch (err) {
      setPhotosState((prev) =>
        prev && prev.clientId === client.id
          ? { ...prev, items: prev.items.map((item) => (item.id === photo.id ? { ...item, locationId: previous } : item)) }
          : prev,
      );
      setUploadError(err instanceof Error ? err.message : "Could not update photo location.");
    }
  }

  async function handleCaptionCommit(photo: ClientLocationPhoto, nextCaption: string) {
    if (nextCaption === photo.caption) return;
    setUploadError(null);
    const previous = photo.caption;
    setPhotosState((prev) =>
      prev && prev.clientId === client.id
        ? { ...prev, items: prev.items.map((item) => (item.id === photo.id ? { ...item, caption: nextCaption } : item)) }
        : prev,
    );
    try {
      await updateClientPhoto(photo.id, { caption: nextCaption });
      setPhotosVersion((v) => v + 1);
    } catch (err) {
      setPhotosState((prev) =>
        prev && prev.clientId === client.id
          ? { ...prev, items: prev.items.map((item) => (item.id === photo.id ? { ...item, caption: previous } : item)) }
          : prev,
      );
      setUploadError(err instanceof Error ? err.message : "Could not save photo caption.");
    }
  }

  async function handleDeletePhoto(photo: ClientLocationPhoto) {
    if (deletingPhotoId) return;
    setDeletingPhotoId(photo.id);
    setUploadError(null);
    try {
      await deleteClientPhoto(photo);
      setPhotosState((prev) =>
        prev && prev.clientId === client.id
          ? { ...prev, items: prev.items.filter((item) => item.id !== photo.id) }
          : prev,
      );
      setPhotosVersion((v) => v + 1);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not delete photo.");
    } finally {
      setDeletingPhotoId(null);
    }
  }

  function openPhotoLightbox(list: ClientLocationPhoto[], startId: string) {
    const entries = list.map((item) => photoToFileEntry(item, client.locations));
    const idx = list.findIndex((item) => item.id === startId);
    if (idx >= 0) setPhotoPreview({ entries, index: idx });
  }

  function onDropBulk(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    const dropped = Array.from(event.dataTransfer.files ?? []);
    if (dropped.length === 0) return;
    const targetLocationId = activePhotoFilter !== "all" && activePhotoFilter !== "unassigned" ? activePhotoFilter : null;
    void handleUploadFiles(dropped, targetLocationId);
  }

  const bulkUploadLocationId = activePhotoFilter !== "all" && activePhotoFilter !== "unassigned" ? activePhotoFilter : null;

  const canReadPrices = useCanReadPrices();
  return (
    <div className="space-y-6 border-t border-line bg-raised/30 px-5 py-5">
      {/* Default client margin */}
      {canReadPrices ? (
      <section aria-label="Default margin" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel px-3.5 py-2.5">
        <div className="min-w-0">
          <h4 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
            <Percent size={13.5} className="text-muted" aria-hidden="true" />
            Default margin
          </h4>
          <p className="mt-0.5 text-[11.5px] text-muted">
            Applied automatically whenever you pick this client in a chat. You can still override it per job.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex items-center rounded-lg border border-line bg-raised/50 px-2 py-1 focus-within:border-accent focus-within:bg-panel">
            <input
              key={client.marginPercent}
              type="number"
              min={0}
              max={100}
              step="0.5"
              defaultValue={client.marginPercent}
              aria-label={`Default margin for ${client.name}`}
              onFocus={(event) => event.currentTarget.select()}
              onBlur={(event) => {
                const raw = event.currentTarget.value.trim();
                if (raw === "") {
                  event.currentTarget.value = String(client.marginPercent);
                  return;
                }
                const next = clampClientMargin(raw);
                if (next !== client.marginPercent) change((current) => ({ ...current, marginPercent: next }));
                else event.currentTarget.value = String(client.marginPercent);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              className="w-12 bg-transparent text-right font-mono text-[13px] font-semibold text-ink outline-none"
            />
            <span className="ml-1 text-xs font-medium text-muted">%</span>
          </span>
          {client.marginPercent !== DEFAULT_CLIENT_MARGIN ? (
            <button
              type="button"
              onClick={() => change((current) => ({ ...current, marginPercent: DEFAULT_CLIENT_MARGIN }))}
              className="text-[11px] text-muted underline-offset-2 transition-colors hover:text-ink hover:underline"
            >
              Reset to {DEFAULT_CLIENT_MARGIN}%
            </button>
          ) : null}
        </div>
      </section>
      ) : (
        <section aria-label="Default margin" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel px-3.5 py-2.5">
          <div className="min-w-0">
            <h4 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
              <Percent size={13.5} className="text-muted" aria-hidden="true" />
              Default margin
            </h4>
            <p className="mt-0.5 text-[11.5px] text-muted">Visible to admins and managers only.</p>
          </div>
          <span className="font-mono text-[13px] font-semibold text-muted">{PRICE_DASH}</span>
        </section>
      )}

      <section aria-label="Contacts">
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 text-[13px] font-medium">
            <UserRound size={14} className="text-muted" aria-hidden="true" />
            Contacts
          </h4>
          <button
            type="button"
            onClick={() => change((current) => ({ ...current, contacts: [...current.contacts, { id: newId("contact"), name: "", role: "", phone: "", email: "" }] }))}
            className="btn btn-secondary px-2.5 py-1 text-xs"
          >
            <Plus size={13} strokeWidth={2.5} aria-hidden="true" />
            Add contact
          </button>
        </div>
        {client.contacts.length === 0 ? (
          <p className="mt-2 text-xs text-muted">No contacts yet. Add the people you deal with, such as a general manager.</p>
        ) : (
          <div className="mt-2 overflow-hidden rounded-lg border border-line bg-panel">
            <div className="grid grid-cols-[1fr_1fr_1fr_1.4fr_2rem] gap-1 border-b border-line bg-raised/50 px-2 py-1.5 text-[11px] text-subtle">
              <span className="px-2">Name</span>
              <span className="px-2">Role</span>
              <span className="px-2">Phone</span>
              <span className="px-2">Email</span>
              <span />
            </div>
            <ul className="divide-y divide-line">
              {client.contacts.map((contact) => (
                <li key={contact.id} className="grid grid-cols-[1fr_1fr_1fr_1.4fr_2rem] items-center gap-1 px-2 py-1">
                  <TextCell value={contact.name} label="Name" copy placeholder="Samir" onCommit={(name) => editContact(contact.id, { name })} />
                  <TextCell value={contact.role} label="Role" copy placeholder="General manager" onCommit={(role) => editContact(contact.id, { role })} />
                  <TextCell value={contact.phone} label="Phone" copy placeholder="Phone number" type="tel" onCommit={(phone) => editContact(contact.id, { phone })} />
                  <TextCell value={contact.email} label="Email" copy placeholder="name@company.com" type="email" onCommit={(email) => editContact(contact.id, { email })} />
                  <span className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => change((current) => ({ ...current, contacts: current.contacts.filter((item) => item.id !== contact.id) }))}
                      aria-label="Remove this contact"
                      title="Remove"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-subtle transition-colors hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section aria-label="Locations">
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 text-[13px] font-medium">
            <MapPin size={14} className="text-muted" aria-hidden="true" />
            Locations and sizes
          </h4>
          <button
            type="button"
            onClick={() =>
              change((current) => ({
                ...current,
                locations: [...current.locations, { id: newId("location"), place: "", spot: "", widthMm: 0, heightMm: 0, depthMm: 0, notes: "" }],
              }))
            }
            className="btn btn-secondary px-2.5 py-1 text-xs"
          >
            <Plus size={13} strokeWidth={2.5} aria-hidden="true" />
            Add location
          </button>
        </div>
        {client.locations.length === 0 ? (
          <p className="mt-2 text-xs text-muted">
            No locations yet. Add each place a stand goes, or bulk-upload site photos below first.
          </p>
        ) : (
          <div className="mt-2 overflow-hidden rounded-lg border border-line bg-panel">
            <div className="grid grid-cols-[1.3fr_1.2fr_4.5rem_4.5rem_4.5rem_6.25rem] gap-1 border-b border-line bg-raised/50 px-2 py-1.5 text-[11px] text-subtle">
              <span className="px-2">Place</span>
              <span className="px-2">Where inside</span>
              <span className="px-2 text-right">Width mm</span>
              <span className="px-2 text-right">Height mm</span>
              <span className="px-2 text-right">Depth mm</span>
              <span />
            </div>
            <ul className="divide-y divide-line">
              {client.locations.map((location) => {
                const locPhotos = photosByLocation.get(location.id) ?? [];
                const isUploadingHere = uploadingTarget?.locationId === location.id;
                return (
                  <li key={location.id} className="px-2 py-1.5">
                    <div className="grid grid-cols-[1.3fr_1.2fr_4.5rem_4.5rem_4.5rem_6.25rem] items-center gap-1">
                      <TextCell value={location.place} label="Place" placeholder="Dbayeh" onCommit={(place) => editLocation(location.id, { place })} />
                      <TextCell value={location.spot} label="Where inside" placeholder="Next to the entrance" onCommit={(spot) => editLocation(location.id, { spot })} />
                      <SizeCell value={location.widthMm} label="Width" onCommit={(widthMm) => editLocation(location.id, { widthMm })} />
                      <SizeCell value={location.heightMm} label="Height" onCommit={(heightMm) => editLocation(location.id, { heightMm })} />
                      <SizeCell value={location.depthMm} label="Depth" onCommit={(depthMm) => editLocation(location.id, { depthMm })} />
                      <span className="flex items-center justify-end gap-0.5">
                        <label
                          title="Upload photos for this location"
                          aria-label={`Upload photos for ${locationLabel(location)}`}
                          className={`flex h-7 cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 text-xs transition-colors hover:bg-raised hover:text-ink ${
                            locPhotos.length > 0 ? "text-accent" : "text-muted"
                          } ${uploadingTarget ? "pointer-events-none opacity-45" : ""}`}
                        >
                          {isUploadingHere ? (
                            <BrandMark size={13} spinning />
                          ) : (
                            <ImagePlus size={14} aria-hidden="true" />
                          )}
                          {locPhotos.length > 0 ? <span className="font-mono text-[11px]">{locPhotos.length}</span> : null}
                          <input
                            type="file"
                            multiple
                            accept="image/*,.heic,.heif"
                            disabled={Boolean(uploadingTarget)}
                            className="sr-only"
                            onChange={(event) => {
                              const picked = Array.from(event.target.files ?? []);
                              event.currentTarget.value = "";
                              void handleUploadFiles(picked, location.id);
                            }}
                          />
                        </label>
                        <CopyButton compact text={locationText(location)} label="Copy this location" />
                        <button
                          type="button"
                          onClick={() => removeLocation(location.id)}
                          aria-label="Remove this location"
                          title="Remove"
                          className="flex h-7 w-7 items-center justify-center rounded-md text-subtle transition-colors hover:bg-danger-soft hover:text-danger"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </span>
                    </div>

                    {/* Site notes + attached location photo thumbnails */}
                    <div className="mt-1 flex flex-wrap items-center gap-2 px-1">
                      <input
                        key={location.notes}
                        type="text"
                        defaultValue={location.notes}
                        aria-label={`Notes for ${locationLabel(location)}`}
                        placeholder="Notes (ceiling height, power outlet, obstacles…)"
                        maxLength={500}
                        onBlur={(event) => {
                          const trimmed = event.currentTarget.value.trim();
                          if (trimmed !== location.notes) editLocation(location.id, { notes: trimmed });
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur();
                        }}
                        className="min-w-44 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[12px] text-muted outline-none transition-colors placeholder:text-subtle/75 hover:bg-raised focus:border-line-strong focus:bg-raised focus:text-ink"
                      />
                      {locPhotos.length > 0 ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                          {locPhotos.slice(0, 5).map((photo) => (
                            <button
                              key={photo.id}
                              type="button"
                              onClick={() => openPhotoLightbox(locPhotos, photo.id)}
                              title={photo.caption || photo.filename}
                              className="h-8 w-8 overflow-hidden rounded-md border border-line bg-raised transition-transform hover:scale-105 hover:border-accent"
                            >
                              <PhotoThumb photo={photo} />
                            </button>
                          ))}
                          {locPhotos.length > 5 ? (
                            <button
                              type="button"
                              onClick={() => setPhotoFilter(location.id)}
                              className="flex h-8 items-center justify-center rounded-md border border-line bg-raised px-1.5 font-mono text-[10.5px] text-muted hover:text-ink"
                            >
                              +{locPhotos.length - 5}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      {/* Bulk & per-location site photo gallery */}
      <section aria-label="Location photos">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h4 className="flex items-center gap-1.5 text-[13px] font-medium">
              <Camera size={14} className="text-muted" aria-hidden="true" />
              Location photos
              {!photosLoading && photos.length > 0 ? (
                <span className="font-mono text-[11px] font-normal text-subtle">{photos.length}</span>
              ) : null}
            </h4>
            {uploadingTarget ? (
              <span className="inline-flex items-center gap-1.5 text-[11.5px] text-accent">
                <BrandMark size={12} spinning />
                Uploading {uploadingTarget.done}/{uploadingTarget.total}…
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {photos.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-panel p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setPhotoFilter("all")}
                  className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                    activePhotoFilter === "all" ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"
                  }`}
                >
                  All<span className="ml-1 font-mono text-[10px] opacity-75">{photos.length}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPhotoFilter("unassigned")}
                  className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                    activePhotoFilter === "unassigned" ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"
                  }`}
                >
                  Unassigned
                  {unassignedCount > 0 ? <span className="ml-1 font-mono text-[10px] opacity-75">{unassignedCount}</span> : null}
                </button>
                {client.locations.length > 0 ? (
                  <select
                    aria-label="Filter photos by location"
                    value={activePhotoFilter === "all" || activePhotoFilter === "unassigned" ? "" : activePhotoFilter}
                    onChange={(event) => setPhotoFilter(event.target.value || "all")}
                    className="max-w-36 rounded-md bg-transparent px-1.5 py-0.5 text-[11px] text-muted outline-none hover:text-ink"
                  >
                    <option value="">By location…</option>
                    {client.locations.map((loc) => {
                      const count = photosByLocation.get(loc.id)?.length ?? 0;
                      return (
                        <option key={loc.id} value={loc.id}>
                          {locationLabel(loc)} ({count})
                        </option>
                      );
                    })}
                  </select>
                ) : null}
              </div>
            ) : null}

            <button
              type="button"
              disabled={Boolean(uploadingTarget)}
              onClick={() => bulkFileInputRef.current?.click()}
              className="btn btn-secondary px-2.5 py-1 text-xs disabled:opacity-45"
            >
              <Upload size={13} strokeWidth={2.2} aria-hidden="true" />
              Upload photos
            </button>
            <input
              ref={bulkFileInputRef}
              type="file"
              multiple
              accept="image/*,.heic,.heif"
              className="sr-only"
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []);
                event.currentTarget.value = "";
                void handleUploadFiles(picked, bulkUploadLocationId);
              }}
            />
          </div>
        </div>

        {uploadError ? (
          <p className="mt-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">{uploadError}</p>
        ) : null}

        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (!dragActive) setDragActive(true);
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node)) return;
            setDragActive(false);
          }}
          onDrop={onDropBulk}
          className={`mt-2 rounded-xl border transition-colors ${
            dragActive
              ? "border-dashed border-accent bg-accent-soft/35"
              : photos.length === 0
                ? "border-dashed border-line bg-panel/70"
                : "border-transparent"
          }`}
        >
          {photosLoading ? (
            <div className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3.5 py-4 text-xs text-muted">
              <BrandMark size={14} spinning />
              <span>Loading location photos…</span>
            </div>
          ) : photosError ? (
            <p className="px-3 py-3 text-xs text-muted">Could not load location photos for this client.</p>
          ) : photos.length === 0 ? (
            <button
              type="button"
              disabled={Boolean(uploadingTarget)}
              onClick={() => bulkFileInputRef.current?.click()}
              className="flex w-full flex-col items-center justify-center gap-1.5 px-4 py-6 text-center transition-colors hover:bg-raised/40"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-raised text-muted">
                <Camera size={16} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span className="text-xs font-medium text-ink">
                Drop site photos here or click to upload
              </span>
              <span className="max-w-md text-[11px] text-muted">
                Upload multiple real location photos at once—even before adding locations. Original resolution is preserved so written sizes stay sharp.
              </span>
            </button>
          ) : visiblePhotos.length === 0 ? (
            <p className="rounded-lg border border-line bg-panel px-3.5 py-4 text-xs text-muted">
              No photos in this filter. Drop photos here to upload directly.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
              {visiblePhotos.map((photo) => {
                const isDeleting = deletingPhotoId === photo.id;
                return (
                  <div
                    key={photo.id}
                    className="group flex flex-col overflow-hidden rounded-xl border border-line bg-panel transition-colors hover:border-line-strong"
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-raised">
                      <button
                        type="button"
                        onClick={() => openPhotoLightbox(visiblePhotos, photo.id)}
                        aria-label={`Preview ${photo.filename}`}
                        className="block h-full w-full cursor-pointer"
                      >
                        <PhotoThumb photo={photo} className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]" />
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => {
                          if (window.confirm(`Delete photo "${photo.filename}"?`)) void handleDeletePhoto(photo);
                        }}
                        aria-label={`Delete ${photo.filename}`}
                        title="Delete photo"
                        className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-md bg-black/55 text-white opacity-0 backdrop-blur-[2px] transition-opacity hover:bg-danger group-hover:opacity-100 focus:opacity-100 disabled:opacity-40"
                      >
                        {isDeleting ? <BrandMark size={11} spinning /> : <Trash2 size={12} aria-hidden="true" />}
                      </button>
                      {photo.widthPx && photo.heightPx ? (
                        <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 font-mono text-[10px] text-white/90 backdrop-blur-[2px]">
                          {photo.widthPx}×{photo.heightPx}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-1 flex-col gap-1 p-2">
                      <select
                        aria-label={`Location for ${photo.filename}`}
                        value={photo.locationId ?? ""}
                        onChange={(event) => void handleAssignPhoto(photo, event.target.value || null)}
                        className="w-full truncate rounded-md border border-line bg-raised/50 px-1.5 py-1 text-[11px] font-medium text-ink outline-none transition-colors hover:bg-raised focus:border-accent"
                      >
                        <option value="">Unassigned</option>
                        {client.locations.map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {locationLabel(loc)}
                          </option>
                        ))}
                      </select>

                      <input
                        key={`${photo.id}:${photo.caption}`}
                        type="text"
                        defaultValue={photo.caption}
                        aria-label={`Caption for ${photo.filename}`}
                        placeholder="Add caption…"
                        maxLength={300}
                        onBlur={(event) => void handleCaptionCommit(photo, event.currentTarget.value.trim())}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur();
                        }}
                        className="w-full rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[11.5px] text-muted outline-none transition-colors placeholder:text-subtle/75 hover:bg-raised focus:border-line-strong focus:bg-raised focus:text-ink"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <ClientFilesSection client={client} photosVersion={photosVersion} onOpenQuotation={onOpenQuotation} />

      {photoPreview && photoPreview.entries[photoPreview.index] ? (
        <ClientFilePreviewDialog
          entries={photoPreview.entries}
          index={photoPreview.index}
          onNavigate={(nextIndex) => setPhotoPreview((current) => (current ? { ...current, index: nextIndex } : null))}
          onOpenQuotation={onOpenQuotation}
          onClose={() => setPhotoPreview(null)}
        />
      ) : null}
    </div>
  );
}

function formatBytes(bytes: number | null) {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatFileDate(iso: string) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function quoteStatusStyle(status?: string) {
  switch (status) {
    case "won":
      return "bg-success-soft text-success";
    case "sent":
      return "bg-accent-soft text-accent";
    case "lost":
    case "cancelled":
      return "bg-danger-soft text-danger";
    default:
      return "bg-raised text-muted";
  }
}

function downloadNameFor(entry: ClientFileEntry) {
  if (entry.kind === "quotation") {
    return `${entry.quoteRef || "quotation"}${entry.quoteRevision && entry.quoteRevision > 1 ? `-r${entry.quoteRevision}` : ""}.pdf`;
  }
  return entry.name;
}

function isImageEntry(entry: ClientFileEntry) {
  return (
    entry.kind === "simulation" ||
    entry.kind === "location_photo" ||
    entry.mime.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|svg|heic|heif)$/i.test(entry.name)
  );
}

function isPdfEntry(entry: ClientFileEntry) {
  return entry.kind === "quotation" || entry.mime === "application/pdf" || entry.name.toLowerCase().endsWith(".pdf");
}

/** Simple, clean in-app preview lightbox for client PDFs, quotations, images, and simulations. */
function ClientFilePreviewDialog({
  entries,
  index,
  onNavigate,
  onOpenQuotation,
  onClose,
}: {
  entries: ClientFileEntry[];
  index: number;
  onNavigate: (nextIndex: number) => void;
  onOpenQuotation?: (chatId: string) => void;
  onClose: () => void;
}) {
  const canReadPrices = useCanReadPrices();
  const entry = entries[index];
  const [resolved, setResolved] = useState<{ id: string; url: string | null; failed: boolean } | null>(null);
  const [dims, setDims] = useState<{ id: string; w: number; h: number } | null>(null);
  const [downloading, setDownloading] = useState(false);

  const canPrev = index > 0;
  const canNext = index < entries.length - 1;
  const isDraftQuote = Boolean(entry?.draftQuote);
  const isImage = entry ? isImageEntry(entry) : false;
  const isPdf = entry ? isPdfEntry(entry) : false;

  useEffect(() => {
    if (!entry?.path) return;
    let live = true;
    void resolveClientFileUrl(entry.bucket, entry.path).then((url) => {
      if (live) setResolved({ id: entry.id, url, failed: !url });
    });
    return () => {
      live = false;
    };
  }, [entry]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      } else if (event.key === "ArrowLeft" && canPrev) {
        event.preventDefault();
        onNavigate(index - 1);
      } else if (event.key === "ArrowRight" && canNext) {
        event.preventDefault();
        onNavigate(index + 1);
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [canNext, canPrev, index, onClose, onNavigate]);

  if (!entry || typeof window === "undefined") return null;

  const loading = !isDraftQuote && Boolean(entry.path) && resolved?.id !== entry.id;
  const url = resolved?.id === entry.id ? resolved.url : null;
  const failed = !isDraftQuote && (!entry.path || (resolved?.id === entry.id && resolved.failed));
  const naturalDims = dims?.id === entry.id ? dims : null;
  const titleLabel =
    entry.kind === "quotation" && entry.quoteRef
      ? `${entry.quoteRef}${entry.quoteRevision && entry.quoteRevision > 1 ? ` rev ${entry.quoteRevision}` : ""} · ${entry.name}`
      : entry.name;

  async function handleDownload() {
    if (!entry?.path || downloading) return;
    setDownloading(true);
    try {
      const name = downloadNameFor(entry);
      const signed = await resolveClientFileUrl(entry.bucket, entry.path, name);
      if (!signed) return;
      const link = window.document.createElement("a");
      link.href = signed;
      link.download = name;
      link.click();
    } finally {
      setDownloading(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${titleLabel}`}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[3px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="animate-pop flex h-[min(88dvh,860px)] w-full max-w-[980px] flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-pop">
        {/* Top bar */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                entry.kind === "quotation" || isImage
                  ? "border-accent-line/60 bg-accent-soft/80 text-accent"
                  : isPdf
                    ? "border-danger/25 bg-danger-soft text-danger"
                    : "border-line bg-raised text-muted"
              }`}
            >
              {isImage ? (
                <ImageIcon size={14} strokeWidth={2} />
              ) : isPdf ? (
                <FileText size={14} strokeWidth={2} />
              ) : (
                <FileIcon size={14} strokeWidth={2} />
              )}
            </span>
            <div className="min-w-0">
              <p className="truncate text-[13.5px] font-semibold leading-tight text-ink">{titleLabel}</p>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                {entry.kind === "quotation" ? (
                  <span className="font-mono font-medium text-ink tabular-nums">
                    {formatPrice(entry.grandTotalCents, canReadPrices)}
                  </span>
                ) : null}
                {naturalDims ? (
                  <span className="font-mono text-subtle">{naturalDims.w} × {naturalDims.h}</span>
                ) : null}
                {entry.bytes ? <span className="font-mono text-subtle">{formatBytes(entry.bytes)}</span> : null}
                {entry.date ? <span className="text-subtle">{formatFileDate(entry.date)}</span> : null}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {entries.length > 1 ? (
              <div className="mr-1 flex items-center gap-0.5 rounded-lg border border-line bg-raised/50 p-0.5">
                <button
                  type="button"
                  disabled={!canPrev}
                  onClick={() => onNavigate(index - 1)}
                  aria-label="Previous file"
                  title="Previous (←)"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-35"
                >
                  <ChevronLeft size={14} strokeWidth={2.2} aria-hidden="true" />
                </button>
                <span className="px-1.5 font-mono text-[11px] text-muted tabular-nums">
                  {index + 1}/{entries.length}
                </span>
                <button
                  type="button"
                  disabled={!canNext}
                  onClick={() => onNavigate(index + 1)}
                  aria-label="Next file"
                  title="Next (→)"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-35"
                >
                  <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            ) : null}

            {entry.draftQuote?.chatId && onOpenQuotation ? (
              <button
                type="button"
                onClick={() => {
                  const chatId = entry.draftQuote?.chatId;
                  onClose();
                  if (chatId) onOpenQuotation(chatId);
                }}
                className="btn btn-primary h-8 px-3 text-xs"
              >
                <ExternalLink size={13} strokeWidth={2} aria-hidden="true" />
                Open in studio
              </button>
            ) : null}

            {url ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                title="Open in new tab"
                aria-label="Open in new tab"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-panel text-muted transition-colors hover:bg-raised hover:text-ink"
              >
                <ExternalLink size={14} strokeWidth={2} aria-hidden="true" />
              </a>
            ) : null}

            {entry.path ? (
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownload()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:bg-raised disabled:opacity-45"
              >
                {downloading ? (
                  <BrandMark size={13} spinning />
                ) : (
                  <Download size={13} strokeWidth={2} aria-hidden="true" />
                )}
                Download
              </button>
            ) : null}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              title="Close (Esc)"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
            >
              <X size={16} strokeWidth={2.1} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Preview canvas */}
        <div
          className={`relative min-h-0 flex-1 overflow-auto ${
            entry.draftQuote ? "bg-[#e7e5e0] p-6" : "flex items-center justify-center bg-raised/55 p-4"
          }`}
        >
          {entry.draftQuote ? (
            <QuotePaper
              title={entry.draftQuote.title}
              clientName={entry.draftQuote.clientName}
              document={entry.draftQuote.document}
              sections={entry.draftQuote.sections}
              lines={entry.draftQuote.lines}
              quote={entry.draftQuote.quote}
              marginPercent={entry.draftQuote.marginPercent}
              dateLabel={formatFileDate(entry.date) || undefined}
            />
          ) : loading ? (
            <div className="flex items-center gap-2 text-xs text-muted">
              <BrandMark size={16} spinning />
              <span>Loading preview…</span>
            </div>
          ) : failed || !url ? (
            <div className="flex flex-col items-center gap-2 text-center">
              <FileIcon size={28} strokeWidth={1.6} className="text-subtle" aria-hidden="true" />
              <p className="text-sm font-medium text-ink">Preview unavailable</p>
              <p className="text-xs text-muted">This file could not be loaded for inline preview.</p>
            </div>
          ) : isImage ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              key={entry.id}
              src={url}
              alt={entry.name}
              onLoad={(event) => {
                const img = event.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setDims({ id: entry.id, w: img.naturalWidth, h: img.naturalHeight });
                }
              }}
              className="max-h-full max-w-full rounded-xl object-contain shadow-float"
            />
          ) : isPdf ? (
            <iframe
              key={entry.id}
              src={url}
              title={titleLabel}
              className="h-full w-full rounded-xl border border-line bg-white shadow-soft"
            />
          ) : (
            <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-line bg-panel px-6 py-7 text-center shadow-soft">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-raised text-muted" aria-hidden="true">
                <FileIcon size={22} strokeWidth={1.8} />
              </span>
              <div>
                <p className="text-sm font-semibold text-ink">{entry.name}</p>
                <p className="mt-1 text-xs text-muted">Inline preview is available for images and PDFs.</p>
              </div>
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownload()}
                className="btn btn-primary px-3.5 py-2 text-xs"
              >
                <Download size={13} strokeWidth={2.2} aria-hidden="true" />
                Download file
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    window.document.body,
  );
}

type FileFilter = "all" | "quotations" | "photos" | "chat";

function ClientFilesSection({
  client,
  photosVersion,
  onOpenQuotation,
}: {
  client: Client;
  photosVersion: number;
  onOpenQuotation?: (chatId: string) => void;
}) {
  const canReadPrices = useCanReadPrices();
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; files: ClientFileEntry[] }
    | { status: "error" }
  >({ status: "loading" });
  const [filter, setFilter] = useState<FileFilter>("all");
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadClientFiles({ id: client.id, name: client.name, locations: client.locations })
      .then((files) => {
        if (live) setState({ status: "ready", files });
      })
      .catch(() => {
        if (live) setState({ status: "error" });
      });
    return () => {
      live = false;
    };
  }, [client.id, client.name, client.locations, photosVersion]);

  const files = useMemo(() => (state.status === "ready" ? state.files : []), [state]);
  const quotationCount = useMemo(() => files.filter((file) => file.kind === "quotation").length, [files]);
  const locationPhotoCount = useMemo(() => files.filter((file) => file.kind === "location_photo").length, [files]);
  const chatFileCount = useMemo(
    () => files.filter((file) => file.kind !== "quotation" && file.kind !== "location_photo").length,
    [files],
  );
  const shown = useMemo(() => {
    if (filter === "quotations") return files.filter((file) => file.kind === "quotation");
    if (filter === "photos") return files.filter((file) => file.kind === "location_photo");
    if (filter === "chat") return files.filter((file) => file.kind !== "quotation" && file.kind !== "location_photo");
    return files;
  }, [files, filter]);

  const previewableEntries = useMemo(() => shown.filter((entry) => Boolean(entry.path || entry.draftQuote)), [shown]);

  function openPreview(entry: ClientFileEntry) {
    const idx = previewableEntries.findIndex((candidate) => candidate.id === entry.id);
    if (idx >= 0) setPreviewIndex(idx);
  }

  async function downloadFile(entry: ClientFileEntry) {
    if (!entry.path) return;
    setDownloadingId(entry.id);
    try {
      const name = downloadNameFor(entry);
      const url = await resolveClientFileUrl(entry.bucket, entry.path, name);
      if (!url) return;
      const link = window.document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <section aria-label="Files">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[13px] font-medium">
          <FolderOpen size={14} className="text-muted" aria-hidden="true" />
          Files
          {state.status === "ready" && files.length > 0 ? (
            <span className="font-mono text-[11px] font-normal text-subtle">{files.length}</span>
          ) : null}
        </h4>

        {state.status === "ready" && files.length > 0 ? (
          <div className="flex items-center gap-1 rounded-lg border border-line bg-panel p-0.5 text-[11px]">
            {(
              [
                { id: "all", label: "All", count: files.length },
                { id: "quotations", label: "Quotations", count: quotationCount },
                { id: "photos", label: "Location photos", count: locationPhotoCount },
                { id: "chat", label: "Chat files", count: chatFileCount },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setFilter(tab.id);
                    setPreviewIndex(null);
                  }}
                  className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                    active ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"
                  }`}
                >
                  {tab.label}
                  {tab.count > 0 ? <span className="ml-1 font-mono text-[10px] opacity-75">{tab.count}</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {state.status === "loading" ? (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-panel px-3.5 py-4 text-xs text-muted">
          <BrandMark size={14} spinning />
          <span>Loading files…</span>
        </div>
      ) : state.status === "error" ? (
        <p className="mt-2 text-xs text-muted">Could not load files for this client.</p>
      ) : files.length === 0 ? (
        <p className="mt-2 text-xs text-muted">No files yet. Chat attachments, simulations, and quotation PDFs for this client will appear here.</p>
      ) : shown.length === 0 ? (
        <p className="mt-2 text-xs text-muted">No files in this category.</p>
      ) : (
        <div className="mt-2 overflow-hidden rounded-lg border border-line bg-panel">
          <ul className="divide-y divide-line">
            {shown.map((entry) => {
              const isImage = isImageEntry(entry);
              const isPdf = isPdfEntry(entry);
              const canPreview = Boolean(entry.path || entry.draftQuote);
              const downloading = downloadingId === entry.id;
              const dateText = formatFileDate(entry.date);
              const sizeText = formatBytes(entry.bytes);
              return (
                <li key={entry.id} className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-raised/40">
                  <button
                    type="button"
                    disabled={!canPreview}
                    onClick={() => openPreview(entry)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                        entry.kind === "quotation"
                          ? "border-accent-line/60 bg-accent-soft/80 text-accent"
                          : isImage
                            ? "border-accent-line/50 bg-accent-soft/55 text-accent"
                            : isPdf
                              ? "border-danger/25 bg-danger-soft text-danger"
                              : "border-line bg-raised text-muted"
                      }`}
                    >
                      {isImage ? (
                        <ImageIcon size={14} strokeWidth={2} />
                      ) : isPdf ? (
                        <FileText size={14} strokeWidth={2} />
                      ) : (
                        <FileIcon size={14} strokeWidth={2} />
                      )}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        {entry.kind === "quotation" && entry.quoteRef ? (
                          <span className="shrink-0 font-mono text-[11.5px] font-semibold text-brand-navy dark:text-accent">
                            {entry.quoteRef}
                            {entry.quoteRevision && entry.quoteRevision > 1 ? ` rev ${entry.quoteRevision}` : ""}
                          </span>
                        ) : null}
                        <span className="min-w-0 truncate text-[13px] font-medium text-ink">{entry.name}</span>
                        {entry.kind === "quotation" && entry.quoteStatus ? (
                          <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold capitalize ${quoteStatusStyle(entry.quoteStatus)}`}>
                            {entry.quoteStatus}
                          </span>
                        ) : null}
                        {entry.kind === "simulation" ? (
                          <span className="shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                            Simulation
                          </span>
                        ) : null}
                        {entry.kind === "location_photo" ? (
                          <span className="shrink-0 rounded-md bg-raised px-1.5 py-0.5 text-[10px] font-medium text-muted">
                            Site photo
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                        {entry.kind === "quotation" ? (
                          <span className="font-mono font-medium text-ink tabular-nums">
                            {formatPrice(entry.grandTotalCents, canReadPrices)}
                          </span>
                        ) : null}
                        {entry.kind !== "quotation" && entry.projectTitle ? (
                          <span className="truncate">{entry.projectTitle}</span>
                        ) : null}
                        {sizeText ? <span className="font-mono text-subtle">{sizeText}</span> : null}
                        {dateText ? <span className="text-subtle">{dateText}</span> : null}
                      </span>
                    </span>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {canPreview ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openPreview(entry)}
                          title="Preview file"
                          aria-label={`Preview ${entry.name}`}
                          className="flex h-7 items-center gap-1 rounded-md border border-line bg-panel px-2 text-[11.5px] font-medium text-ink transition-colors hover:bg-raised"
                        >
                          <Eye size={12} strokeWidth={2} aria-hidden="true" />
                          Preview
                        </button>
                        {entry.path ? (
                          <button
                            type="button"
                            disabled={downloading}
                            onClick={() => void downloadFile(entry)}
                            title="Download file"
                            aria-label={`Download ${entry.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-panel text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-45"
                          >
                            {downloading ? (
                              <BrandMark size={13} spinning />
                            ) : (
                              <Download size={12.5} strokeWidth={2} aria-hidden="true" />
                            )}
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-[11px] text-subtle">No PDF</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {previewIndex !== null && previewableEntries[previewIndex] ? (
        <ClientFilePreviewDialog
          entries={previewableEntries}
          index={previewIndex}
          onNavigate={setPreviewIndex}
          onOpenQuotation={onOpenQuotation}
          onClose={() => setPreviewIndex(null)}
        />
      ) : null}
    </section>
  );
}

// --- The page ----------------------------------------------------------------------------------

export function ClientsSettings({
  embedded = false,
  onOpenQuotation,
}: {
  embedded?: boolean;
  onOpenQuotation?: (chatId: string) => void;
}) {
  const canReadPrices = useCanReadPrices();
  const clients = useSyncExternalStore(subscribeClients, getClients, getServerClients);
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const sorted = [...clients].sort((a, b) => a.name.localeCompare(b.name));
    if (!needle) return sorted;
    // Search finds a client by name, contact, phone, email, or place/spot/notes.
    return sorted.filter((client) =>
      [
        client.name,
        ...client.contacts.flatMap((item) => [item.name, item.phone, item.email]),
        ...client.locations.flatMap((item) => [item.place, item.spot, item.notes]),
      ].some((value) => value.toLowerCase().includes(needle)),
    );
  }, [clients, search]);

  const duplicate = name.trim() !== "" && findClientByName(name) !== undefined;

  function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || duplicate) return;
    const client = addClient(name);
    setName("");
    setSearch("");
    setOpenId(client.id);
  }

  return (
    <div className={embedded ? "px-6 py-5 pb-8" : "mx-auto max-w-4xl px-8 pt-10 pb-20"}>
      {!embedded ? (
        <header>
          <h2 className="text-2xl font-semibold tracking-tight">Clients</h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted">
            The companies you build stands for, with their contacts and the places their stands go. Every new chat is for a client: pick one here, or type a new name in the chat and it is added to this list.
          </p>
        </header>
      ) : null}

      <form onSubmit={add} className={`${embedded ? "" : "mt-8"} flex items-center gap-2`}>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="New client name"
          aria-label="New client name"
          maxLength={120}
          className="field flex-1 py-2 text-[13px]"
        />
        <button type="submit" disabled={!name.trim() || duplicate} className="btn btn-primary shrink-0 px-3.5 py-2 text-xs">
          <Plus size={14} strokeWidth={2.5} aria-hidden="true" />
          Add client
        </button>
      </form>
      {duplicate ? <p className="mt-1.5 text-xs text-danger">This client is already in the list.</p> : null}

      <section aria-labelledby="clients-title" className="mt-6 overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
          <h3 id="clients-title" className="text-sm font-semibold">
            All clients <span className="ml-1 font-normal text-muted">{clients.length}</span>
          </h3>
          <label className="relative block w-64">
            <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-subtle" aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, contact or place"
              aria-label="Search clients"
              className="field py-1.5 pl-8 text-[13px]"
            />
          </label>
        </div>

        {clients.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted">No clients yet. Add one above, or type a name in a new chat.</p>
        ) : shown.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted">No client matches &ldquo;{search}&rdquo;.</p>
        ) : (
          <ul className="divide-y divide-line">
            {shown.map((client) => {
              const open = openId === client.id;
              return (
                <li key={client.id}>
                  <div className="flex items-center gap-2 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setOpenId(open ? null : client.id)}
                      aria-expanded={open}
                      aria-label={open ? `Close ${client.name}` : `Open ${client.name}`}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-subtle transition-colors hover:bg-raised hover:text-ink"
                    >
                      <ChevronRight size={15} strokeWidth={2.25} aria-hidden="true" className={`transition-transform duration-200 ${open ? "rotate-90" : ""}`} />
                    </button>
                    <input
                      key={`${client.id}:${client.name}`}
                      defaultValue={client.name}
                      aria-label={`Name of ${client.name}`}
                      maxLength={120}
                      onBlur={(event) => {
                        const next = event.currentTarget.value.trim();
                        const clash = findClientByName(next);
                        if (next && (!clash || clash.id === client.id)) renameClient(client.id, next);
                        else event.currentTarget.value = client.name;
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                      }}
                      className="min-w-0 flex-1 rounded-md bg-transparent px-2 py-1.5 text-[13px] font-medium outline-none transition-colors hover:bg-raised focus:bg-raised"
                    />
                    <span
                      title={canReadPrices ? `Default margin ${client.marginPercent}%` : "Margin hidden"}
                      className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                        canReadPrices && client.marginPercent !== DEFAULT_CLIENT_MARGIN
                          ? "bg-accent-soft font-medium text-accent"
                          : "bg-raised/70 text-subtle"
                      }`}
                    >
                      {canReadPrices ? `${client.marginPercent}%` : PRICE_DASH}
                    </span>
                    <span className="shrink-0 text-xs text-subtle">
                      {client.contacts.length} {client.contacts.length === 1 ? "contact" : "contacts"} · {client.locations.length} {client.locations.length === 1 ? "location" : "locations"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Remove ${client.name} with its contacts and locations? Jobs already made for them are not affected.`)) removeClient(client.id);
                      }}
                      aria-label={`Remove ${client.name}`}
                      title="Remove"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-subtle transition-colors hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                  {open ? <ClientDetail client={client} onOpenQuotation={onOpenQuotation} /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
