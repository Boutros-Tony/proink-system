import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLIENT_MARGIN,
  addClient,
  clampClientMargin,
  clientMarginFor,
  replaceClients,
  updateClient,
} from "./clients";

describe("client margin helpers", () => {
  it("clamps client margins safely and defaults missing or invalid values to 20", () => {
    expect(clampClientMargin(undefined)).toBe(DEFAULT_CLIENT_MARGIN);
    expect(clampClientMargin(null)).toBe(DEFAULT_CLIENT_MARGIN);
    expect(clampClientMargin("")).toBe(DEFAULT_CLIENT_MARGIN);
    expect(clampClientMargin("abc")).toBe(DEFAULT_CLIENT_MARGIN);
    expect(clampClientMargin(0)).toBe(0);
    expect(clampClientMargin("27.5")).toBe(27.5);
    expect(clampClientMargin(-5)).toBe(0);
    expect(clampClientMargin(150)).toBe(100);
  });

  it("resolves margin by client id or name and defaults to 20 when no client is selected", () => {
    replaceClients([]);
    const alpha = addClient("Alpha Retail");
    expect(alpha.marginPercent).toBe(20);
    updateClient(alpha.id, (client) => ({ ...client, marginPercent: 32.5 }));

    expect(clientMarginFor({ id: alpha.id, name: alpha.name })).toBe(32.5);
    expect(clientMarginFor({ id: null, name: "alpha retail" })).toBe(32.5);
    expect(clientMarginFor({ id: null, name: "" })).toBe(20);
    expect(clientMarginFor(null)).toBe(20);
  });
});
