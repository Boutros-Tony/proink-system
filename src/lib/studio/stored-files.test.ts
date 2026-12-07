import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { expandStoredFiles, type StudioGate } from "./server-data";
import { MAX_STORED_FILE_BYTES, readStoredFileLink, storedFileFailure } from "./stored-files";

describe("stored file links", () => {
  it("accepts the studio buckets and refuses anything else", () => {
    expect(readStoredFileLink("sb://studio-attachments/p1/sheet.png")).toEqual({ bucket: "studio-attachments", path: "p1/sheet.png" });
    expect(readStoredFileLink("sb://studio-simulations/p1/sim.png")).toEqual({ bucket: "studio-simulations", path: "p1/sim.png" });
    expect(readStoredFileLink("sb://studio-client-photos/c1/loc.jpg")).toEqual({ bucket: "studio-client-photos", path: "c1/loc.jpg" });
    expect(readStoredFileLink("sb://other-bucket/p1/sheet.png")).toBeNull();
    expect(readStoredFileLink("sb://studio-attachments")).toBeNull();
    expect(readStoredFileLink("https://example.com/sheet.png")).toBeNull();
  });

  it("reports a missing or oversized file as 400 and a storage failure as 502", () => {
    expect(storedFileFailure({ error: null, bytes: 100 })).toBeNull();
    expect(storedFileFailure({ error: null, bytes: MAX_STORED_FILE_BYTES })).toBeNull();
    expect(storedFileFailure({ error: null, bytes: MAX_STORED_FILE_BYTES + 1 })).toBe(400);
    expect(storedFileFailure({ error: null, bytes: null })).toBe(400);
    expect(storedFileFailure({ error: { message: "Object not found", status: 400 }, bytes: null })).toBe(400);
    expect(storedFileFailure({ error: { message: "missing", statusCode: "404" }, bytes: null })).toBe(400);
    expect(storedFileFailure({ error: { message: "down", status: 503 }, bytes: null })).toBe(502);
    expect(storedFileFailure({ error: { message: "network" }, bytes: null })).toBe(502);
  });
});

type Download = { data: { size: number; arrayBuffer: () => Promise<ArrayBuffer> } | null; error: { message: string; status?: number } | null };

function gateFor(download: (bucket: string, path: string) => Promise<Download>): StudioGate {
  return {
    userId: "user",
    role: "member",
    supabase: { storage: { from: (bucket: string) => ({ download: (path: string) => download(bucket, path) }) } },
  } as unknown as StudioGate;
}

function file(filename: string, url: string): UIMessage {
  return { id: "u1", role: "user", parts: [{ type: "file", mediaType: "image/png", filename, url }, { type: "text", text: "price this" }] };
}

describe("expandStoredFiles", () => {
  it("reads an allowed link into a data url and leaves other parts", async () => {
    const raw = Uint8Array.of(1, 2, 3, 4);
    const calls: string[] = [];
    const gate = gateFor(async (bucket, path) => {
      calls.push(`${bucket}/${path}`);
      return { data: { size: raw.byteLength, arrayBuffer: async () => raw.buffer }, error: null };
    });
    const messages = [file("sheet.png", "sb://studio-attachments/p1/sheet.png"), file("inline.png", "data:image/png;base64,AAAA")];
    const before = structuredClone(messages);
    const stored = await expandStoredFiles(messages, gate);
    expect(calls).toEqual(["studio-attachments/p1/sheet.png"]);
    expect(stored.failed).toEqual([]);
    expect(stored.status).toBeNull();
    const part = stored.messages[0].parts[0] as { url: string };
    expect(part.url).toBe(`data:image/png;base64,${Buffer.from(raw).toString("base64")}`);
    expect(stored.messages[0].parts[1]).toEqual({ type: "text", text: "price this" });
    expect((stored.messages[1].parts[0] as { url: string }).url).toBe("data:image/png;base64,AAAA");
    expect(messages).toEqual(before);
  });

  it("refuses another bucket without downloading, and drops the link", async () => {
    const calls: string[] = [];
    const gate = gateFor(async (bucket, path) => {
      calls.push(`${bucket}/${path}`);
      return { data: null, error: { message: "should not download" } };
    });
    const stored = await expandStoredFiles([file("sheet.png", "sb://other-bucket/p1/sheet.png")], gate);
    expect(calls).toEqual([]);
    expect(stored.failed).toEqual(["sheet.png"]);
    expect(stored.status).toBe(400);
    expect(stored.messages[0].parts.map((part) => part.type)).toEqual(["text"]);
    expect(JSON.stringify(stored.messages)).not.toContain("sb://");
  });

  it("names a missing file as 400 and a storage error as 502", async () => {
    const missing = await expandStoredFiles(
      [file("gone.png", "sb://studio-attachments/p1/gone.png")],
      gateFor(async () => ({ data: null, error: { message: "Object not found", status: 400 } })),
    );
    expect(missing.failed).toEqual(["gone.png"]);
    expect(missing.status).toBe(400);
    expect(JSON.stringify(missing.messages)).not.toContain("sb://");

    let read = false;
    const huge = await expandStoredFiles(
      [file("big.png", "sb://studio-simulations/p1/big.png")],
      gateFor(async () => ({
        data: {
          size: MAX_STORED_FILE_BYTES + 1,
          arrayBuffer: async () => {
            read = true;
            return new ArrayBuffer(0);
          },
        },
        error: null,
      })),
    );
    expect(huge.failed).toEqual(["big.png"]);
    expect(huge.status).toBe(400);
    expect(read).toBe(false);

    const down = await expandStoredFiles(
      [file("sheet.png", "sb://studio-attachments/p1/sheet.png"), file("logo.png", "sb://studio-attachments/p1/logo.png")],
      gateFor(async (_bucket, path) => (path.endsWith("logo.png") ? { data: null, error: { message: "down", status: 503 } } : { data: null, error: { message: "missing", status: 404 } })),
    );
    expect(down.failed).toEqual(["sheet.png", "logo.png"]);
    expect(down.status).toBe(502);
  });
});
