"use client";

import { useSyncExternalStore } from "react";
import {
  getServerStudioAccess,
  getStudioAccess,
  subscribeStudioAccess,
  type StudioAccess,
} from "./access";

export function useStudioAccess(): StudioAccess {
  return useSyncExternalStore(subscribeStudioAccess, getStudioAccess, getServerStudioAccess);
}

export function useCanReadPrices(): boolean {
  return useStudioAccess().canReadPrices;
}
