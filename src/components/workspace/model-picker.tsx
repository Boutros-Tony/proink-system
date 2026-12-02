"use client";

import { Check, Cpu, Image as ImageIcon, Sparkles } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Menu, useCloseMenu } from "@/components/workspace/menu";
import {
  EFFORTS,
  findImageModel,
  findModelOption,
  IMAGE_MODEL_CATALOG,
  MODEL_CATALOG,
  providerById,
  supportsEffort,
  type ModelOption,
  type ProviderId,
} from "@/lib/ai/models";
import {
  getModelEffort,
  getServerEffort,
  getServerSettings,
  getStudioSettings,
  setModelEffort,
  setStudioSettings,
  subscribeEffort,
  subscribeSettings,
} from "@/lib/studio/local-booth";

const EFFORT_LABEL = { low: "Low", medium: "Med", high: "High" } as const;

const IMAGE_NOTES: Record<string, string> = {
  "gemini-3-pro-image": "Highest quality",
  "gemini-nano-banana-2.1": "Fast everyday",
};

/** Curated chat models shown in the picker, in display order. */
const VISIBLE_CHAT_MODEL_IDS = [
  "anthropic:claude-opus-5-5",
  "anthropic:claude-fable-5-2",
  "google:gemini-4-neon",
  "google:gemini-3.8-flash",
] as const;

/**
 * Single unified model selector inspired by Antigravity & Cursor.
 * Houses chat models (Premium / Fast), reasoning effort, and Google image simulation models in one organized menu.
 */
export function ModelPicker({
  side = "top",
  align = "left",
  variant = "ghost",
  imageFocus = false,
}: {
  side?: "top" | "bottom";
  align?: "left" | "right";
  variant?: "ghost" | "outline" | "pill";
  /** True when the active skill is Simulation so the trigger highlights the active image model and puts Image Simulation first. */
  imageFocus?: boolean;
}) {
  const settings = useSyncExternalStore(subscribeSettings, getStudioSettings, getServerSettings);
  const effort = useSyncExternalStore(subscribeEffort, () => getModelEffort(settings.provider, settings.model), getServerEffort);
  const chatOption = findModelOption(settings.provider, settings.model);
  const imageOption = findImageModel(settings.imageModel);
  const hasEffort = supportsEffort(settings.provider, settings.model);

  return (
    <Menu
      label={
        <span className="flex max-w-44 items-center gap-1.5 truncate text-[12px] font-medium sm:max-w-56">
          {imageFocus ? (
            <>
              <ImageIcon size={12} strokeWidth={2} className="shrink-0 text-accent" aria-hidden="true" />
              <span className="truncate">{imageOption.label}</span>
            </>
          ) : (
            <>
              <Cpu size={12} strokeWidth={2} className="shrink-0 text-muted" aria-hidden="true" />
              <span className="truncate">{chatOption.label}</span>
              {hasEffort ? (
                <span className="hidden rounded bg-raised px-1.5 py-px text-[10px] font-medium text-muted sm:inline">
                  {EFFORT_LABEL[effort]}
                </span>
              ) : null}
            </>
          )}
        </span>
      }
      side={side}
      align={align}
      width="w-80"
      variant={variant}
    >
      <UnifiedModelMenu
        provider={settings.provider}
        model={settings.model}
        imageModel={settings.imageModel}
        imageFocus={imageFocus}
      />
    </Menu>
  );
}

function UnifiedModelMenu({
  provider,
  model,
  imageModel,
  imageFocus,
}: {
  provider: ProviderId;
  model: string;
  imageModel: string;
  imageFocus: boolean;
}) {
  const close = useCloseMenu();
  const [available, setAvailable] = useState<Record<string, boolean> | null>(null);
  const effort = useSyncExternalStore(subscribeEffort, () => getModelEffort(provider, model), getServerEffort);
  const selectedProvider = providerById(provider);
  const hasEffort = supportsEffort(provider, model);

  useEffect(() => {
    void fetch("/api/providers")
      .then((response) => response.json())
      .then((payload: { available?: Record<string, boolean> }) => setAvailable(payload.available ?? {}))
      .catch(() => setAvailable({}));
  }, []);

  const chatModels = VISIBLE_CHAT_MODEL_IDS.map((id) => MODEL_CATALOG.find((item) => item.id === id)).filter((item): item is ModelOption => Boolean(item));
  const imageReady = available === null || available.google === true;

  function chooseChat(option: ModelOption) {
    setStudioSettings({ provider: option.provider, model: option.model, imageModel });
    close();
  }

  function chooseImage(option: ModelOption) {
    setStudioSettings({ provider, model, imageModel: option.model });
    close();
  }

  const imageSection = (
    <div>
      <div className="flex items-center gap-1.5 px-2.5 pt-1 pb-1.5">
        <ImageIcon size={12} className="text-brand-blue" aria-hidden="true" />
        <p className="eyebrow text-ink">Image simulation</p>
        <span className="ml-auto text-[10px] text-subtle">Google</span>
      </div>
      <div className="space-y-0.5">
        {IMAGE_MODEL_CATALOG.map((item) => {
          const isSelected = imageModel === item.model;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => chooseImage(item)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                isSelected ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-raised"
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.label}</span>
                <span className="block text-[10px] font-normal text-muted">
                  {IMAGE_NOTES[item.model]}
                  {!imageReady ? " · Key missing" : ""}
                </span>
              </span>
              {isSelected ? <Check size={14} strokeWidth={2.5} className="shrink-0 text-accent" aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );

  const chatSections = (
    <>
      {hasEffort ? (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-raised/70 px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-muted">Thinking effort</span>
          <div role="group" aria-label="Reasoning effort" className="inline-flex rounded-lg bg-panel p-0.5 shadow-soft ring-1 ring-line">
            {EFFORTS.map((item) => {
              const active = effort === item;
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setModelEffort(provider, model, item)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    active ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"
                  }`}
                >
                  {EFFORT_LABEL[item]}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-1.5 px-2.5 pt-1 pb-1.5">
        <Sparkles size={12} className="text-brand-navy" aria-hidden="true" />
        <p className="eyebrow text-ink">Models</p>
      </div>
      <div className="space-y-0.5">
        {chatModels.map((item) => {
          const isSelected = provider === item.provider && model === item.model;
          const ready = available === null || available[item.provider] === true;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => chooseChat(item)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                isSelected ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-raised"
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.label}</span>
                <span className="block text-[10px] font-normal text-muted">
                  {item.providerLabel}
                  {!ready ? " · Key missing" : ""}
                </span>
              </span>
              {isSelected ? <Check size={14} strokeWidth={2.5} className="shrink-0 text-accent" aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
    </>
  );

  return (
    <div className="max-h-[70vh] overflow-y-auto p-2">
      {imageFocus ? (
        <>
          {imageSection}
          <div className="my-2.5 h-px bg-line" />
          {chatSections}
        </>
      ) : (
        <>
          {chatSections}
          <div className="my-2.5 h-px bg-line" />
          {imageSection}
        </>
      )}

      {selectedProvider && available !== null && available[provider] !== true ? (
        <p className="mx-1 mt-2.5 rounded-lg bg-raised px-2.5 py-2 text-[11px] leading-4 text-muted">
          Add <span className="font-mono">{selectedProvider.env}</span> to .env.local and restart to run {selectedProvider.label}.
        </p>
      ) : null}
    </div>
  );
}
