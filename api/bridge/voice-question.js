// Versioned, stateless voice boundary: never loads profile, history or memory.
import { hasLumosSession, hostedOpenAIKey, OPENAI_HOSTED_MODEL, openAIReply, readJsonBody } from "../_lib/hosted_lumos.js";

export function voiceQuestionRequest(question) {
  return {
    model: OPENAI_HOSTED_MODEL,
    instructions: "Sen Lumos’sun. Kullanıcının sorusuna kısa ve açık cevap ver.",
    input: question,
    store: false,
    max_output_tokens: 1200,
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  if (!hasLumosSession(req)) return res.status(401).json({ error: "unauthorized" });
  let body;
  try { body = readJsonBody(req); } catch { return res.status(400).json({ error: "invalid_json" }); }
  if (!body || Object.keys(body).some(k => !["question", "version"].includes(k)) ||
      body.version !== 1 || typeof body.question !== "string" ||
      !body.question.trim() || body.question.length > 2000) {
    return res.status(400).json({ error: "question_only_required" });
  }
  const key = hostedOpenAIKey();
  if (!key) return res.status(503).json({ error: "model_unconfigured" });
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(voiceQuestionRequest(body.question.trim())),
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) return res.status(502).json({ error: "model_unavailable" });
    const reply = openAIReply(await response.json());
    if (!reply) return res.status(502).json({ error: "model_unavailable" });
    return res.status(200).json({ reply, version: 1 });
  } catch { return res.status(502).json({ error: "model_unavailable" }); }
}
