import { createDataStreamResponse } from "ai";
import { z } from "zod";
import { isQuotaError, noteQuotaExhausted } from "@/lib/ai/quota";
import { runAgent } from "@/lib/agent/run";
import { TRACKS } from "@/lib/tracks";
import { rateLimited } from "@/lib/rate-limit";

// Node runtime: the local retrieval fallback reads content/sites from disk.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Ample for 100 chat turns; anything larger is not a real conversation. */
const MAX_BODY_CHARS = 512 * 1024;

const BodySchema = z.object({
  messages: z
    .array(z.object({ role: z.string(), content: z.string() }).passthrough())
    .min(1)
    .max(100),
  track: z.enum(TRACKS),
  lang: z.enum(["vi", "en"]),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  site_slug: z
    .string()
    .regex(/^[a-z0-9-]{1,64}$/)
    .optional(),
  intent: z.enum(["arrival_story"]).optional(),
  depth: z.enum(["full"]).optional(),
});

export async function POST(request: Request) {
  const limited = await rateLimited("chat", request);
  if (limited) return limited;

  // Checked before parsing: validating a huge body (e.g. a giant messages array)
  // costs memory and CPU before the schema's own limits can reject it.
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) {
    return Response.json({ error: "Request too large", code: "too_large" }, { status: 413 });
  }

  let parsed;
  try {
    parsed = BodySchema.safeParse(JSON.parse(raw));
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid request", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const { messages, ...rest } = parsed.data;
  const chatMessages = messages
    .filter(
      (m): m is typeof m & { role: "user" | "assistant" } =>
        m.role === "user" || m.role === "assistant",
    )
    .map((m) => ({ role: m.role, content: m.content }));
  if (!chatMessages.some((m) => m.role === "user")) {
    return Response.json({ error: "At least one user message is required" }, { status: 400 });
  }

  return createDataStreamResponse({
    execute: (stream) => runAgent({ ...rest, messages: chatMessages }, stream),
    onError: (error) => {
      console.error("[agent/chat]", error);
      if (isQuotaError(error)) {
        noteQuotaExhausted(error);
        return rest.lang === "vi"
          ? "Hướng dẫn viên AI đã dùng hết lượt miễn phí. Hãy hỏi lại để nhận trích đoạn từ nội dung đã biên soạn; câu trả lời đầy đủ sẽ trở lại khi hạn mức được làm mới."
          : "The AI guide has used up its free allowance. Ask again to get excerpts from the curated content; full answers return when the allowance resets.";
      }
      return rest.lang === "vi"
        ? "Hướng dẫn viên đang gặp sự cố. Vui lòng thử lại sau giây lát."
        : "The guide is having trouble right now. Please try again in a moment.";
    },
  });
}
