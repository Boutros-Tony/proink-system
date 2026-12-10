import {
  resolveEffectiveAccess,
  type EffectiveAccess,
  type StudioRole,
} from "./permissions";

export type StudioAccess = EffectiveAccess & {
  userId: string;
  email: string;
  ready: boolean;
};

const SERVER_STUDIO_ACCESS: StudioAccess = {
  userId: "",
  email: "",
  realRole: "team",
  role: "team",
  canReadPrices: false,
  canWrite: true,
  canManageTeam: false,
  canPreviewAsTeam: false,
  previewingAsTeam: false,
  ready: false,
};

let current: StudioAccess = SERVER_STUDIO_ACCESS;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function getStudioAccess(): StudioAccess {
  return current;
}

export function getServerStudioAccess(): StudioAccess {
  return SERVER_STUDIO_ACCESS;
}

export function subscribeStudioAccess(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initStudioAccess(input: {
  userId: string;
  email: string;
  realRole: StudioRole | string | null;
  previewingAsTeam?: boolean;
}) {
  const effective = resolveEffectiveAccess({
    realRole: input.realRole,
    email: input.email,
    previewCookie: input.previewingAsTeam ? "team" : null,
  });
  const next: StudioAccess = {
    userId: input.userId,
    email: input.email,
    ...effective,
    ready: true,
  };
  if (
    current.ready === next.ready &&
    current.userId === next.userId &&
    current.email === next.email &&
    current.realRole === next.realRole &&
    current.role === next.role &&
    current.canReadPrices === next.canReadPrices &&
    current.canWrite === next.canWrite &&
    current.canManageTeam === next.canManageTeam &&
    current.canPreviewAsTeam === next.canPreviewAsTeam &&
    current.previewingAsTeam === next.previewingAsTeam
  ) {
    return;
  }
  current = next;
  emit();
}

export function isPriceHidden(): boolean {
  return !current.canReadPrices;
}

export function setLocalPreviewAsTeam(enabled: boolean) {
  if (!current.canPreviewAsTeam) return;
  const effective = resolveEffectiveAccess({
    realRole: current.realRole,
    email: current.email,
    previewCookie: enabled ? "team" : null,
  });
  current = {
    ...current,
    ...effective,
  };
  emit();
}
