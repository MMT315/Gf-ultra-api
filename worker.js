/**
 * Cloudflare Worker — GapGPT-compatible OpenAI chat-completions proxy.
 *
 * Required Worker secrets/variables:
 *   GT                 Secret: GapGPT token (never put this in frontend files)
 *   GAPGPT_API_URL     Variable: full upstream chat-completions URL supplied by GapGPT
 *   ALLOWED_ORIGIN     Variable: https://mmt315.github.io
 *
 * Optional:
 *   DEFAULT_MODEL      Variable: gpt-4o-mini
 *
 * Configure with:
 *   npx wrangler secret put GT
 *   npx wrangler deploy
 *
 * IMPORTANT: Set GAPGPT_API_URL to the exact endpoint documented by your GapGPT account.
 * This Worker intentionally does not guess the provider endpoint.
 */
const corsHeaders = origin => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
});

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = env.ALLOWED_ORIGIN || "https://mmt315.github.io";
    const corsOrigin = origin === allowed ? origin : allowed;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(corsOrigin) });
    }
    const url = new URL(request.url);
    if (url.pathname !== "/chat") return json({ error: "Not found" }, 404, corsOrigin);
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, corsOrigin);
    if (origin && origin !== allowed) return json({ error: "Origin not allowed" }, 403, corsOrigin);

    if (!env.GT) return json({ error: "Worker secret GT is not configured" }, 500, corsOrigin);
    if (!env.GAPGPT_API_URL) return json({ error: "GAPGPT_API_URL is not configured" }, 500, corsOrigin);

    let body;
    try { body = await request.json(); }
    catch { return json({ error: "Invalid JSON body" }, 400, corsOrigin); }

    const message = typeof body.message === "string" ? body.message.trim() : "";
    const systemPrompt = typeof body.system_prompt === "string" ? body.system_prompt : "";
    if (!message) return json({ error: "Message is required" }, 400, corsOrigin);
    if (message.length > 12000) return json({ error: "Message is too long" }, 413, corsOrigin);
    if (systemPrompt.length > 12000) return json({ error: "System prompt is too long" }, 400, corsOrigin);

    const upstreamPayload = {
      model: typeof body.model === "string" && body.model ? body.model : (env.DEFAULT_MODEL || "gpt-4o-mini"),
      messages: [
        { role: "system", content: systemPrompt || "به زبان فارسی پاسخ بده. پاسخ‌ها دقیق، محترمانه و مرتبط باشند." },
        { role: "user", content: message }
      ],
      temperature: 0.8
    };

    let upstream;
    try {
      upstream = await fetch(env.GAPGPT_API_URL, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${env.GT}`,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify(upstreamPayload)
      });
    } catch (error) {
      return json({ error: "Could not reach GapGPT upstream", detail: String(error) }, 502, corsOrigin);
    }

    const raw = await upstream.text();
    let result;
    try { result = JSON.parse(raw); }
    catch { return json({ error: "GapGPT returned non-JSON response", upstream_status: upstream.status }, 502, corsOrigin); }

    if (!upstream.ok) {
      // Do not return request headers or secrets to the browser.
      return json({ error: result.error?.message || result.message || "GapGPT request failed", upstream_status: upstream.status }, upstream.status, corsOrigin);
    }

    const reply = result.choices?.[0]?.message?.content
      || result.reply
      || result.output_text
      || null;
    if (!reply) return json({ error: "No assistant text found in GapGPT response", upstream_status: upstream.status }, 502, corsOrigin);

    return json({ reply, model: result.model || upstreamPayload.model }, 200, corsOrigin);
  }
};

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(origin) }
  });
}
