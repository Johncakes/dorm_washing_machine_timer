import { describe, expect, it } from "vitest";
import { z } from "zod";
import { readJsonBody } from "@/lib/server/responses";

const Schema = z.object({ name: z.string() });

/** A body sent in pieces without a declared length, as a client streaming it would. */
function streamed(text: string, pieces: number) {
  const bytes = new TextEncoder().encode(text);
  const size = Math.ceil(bytes.length / pieces);

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
      controller.close();
    },
  });

  // Node needs duplex for a streamed body; the DOM RequestInit type doesn't list it yet.
  const init: RequestInit & { duplex: "half" } = { method: "POST", body, duplex: "half" };

  return new Request("http://localhost/api/x", init);
}

describe("readJsonBody", () => {
  it("parses a body within the limit, counting characters rather than bytes", async () => {
    // 1000 Korean characters are 3000 bytes, still within 1100 characters.
    const name = "세".repeat(1000);

    expect(await readJsonBody(streamed(JSON.stringify({ name }), 7), Schema, 1100)).toEqual({ name });
  });

  it("refuses a body that declares it is too big, without reading it", async () => {
    const request = new Request("http://localhost/api/x", {
      method: "POST",
      headers: { "content-length": String(10_000_000) },
      body: "{}",
    });

    expect(await readJsonBody(request, Schema)).toBeNull();
    expect(request.bodyUsed).toBe(false);
  });

  it("stops reading a streamed body once it passes the limit", async () => {
    expect(await readJsonBody(streamed(JSON.stringify({ name: "x".repeat(50_000) }), 20), Schema)).toBeNull();
  });
});
