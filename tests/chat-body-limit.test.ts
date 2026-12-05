import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/agent/chat/route";

const post = (body: string) =>
  POST(new Request("http://x/api/agent/chat", { method: "POST", body }));

describe("chat route body size", () => {
  it("rejects an oversized body before validating it", async () => {
    // A huge messages array is the shape that makes validation expensive.
    const messages = Array.from({ length: 50_000 }, () => ({ role: "user", content: "x" }));
    const res = await post(JSON.stringify({ messages, track: "foreign", lang: "en" }));
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ code: "too_large" });
  });

  it("still validates normal-sized bodies", async () => {
    const res = await post(JSON.stringify({ messages: [], track: "foreign", lang: "en" }));
    expect(res.status).toBe(400);
  });

  it("rejects bodies that are not JSON", async () => {
    const res = await post("not json");
    expect(res.status).toBe(400);
  });
});
