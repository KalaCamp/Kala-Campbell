// Supabase Edge Function: the Claude stack advisor for the hosted AI Tool Map.
// Deploy:  supabase functions deploy stack-advisor
// Secret:  supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
// Supabase checks the caller's sign-in token before this runs (verify_jwt is on by default),
// so only signed-in users can spend your Claude API credits.
import Anthropic from "npm:@anthropic-ai/sdk";

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let messages: Anthropic.Beta.Messages.BetaMessageParam[];
  try {
    const body = await req.json();
    messages = (body.messages || [])
      .filter((m: { role: string; content: unknown }) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
      .slice(-12)
      .map((m: { role: "user" | "assistant"; content: string }) => ({ role: m.role, content: m.content.slice(0, 60000) }));
    if (!messages.length || messages[messages.length - 1].role !== "user") throw new Error("bad messages");
  } catch {
    return json({ error: "Send { messages: [...] } ending with a user message." }, 400);
  }

  try {
    // Web search can pause a long turn; send the paused turn back so the server finishes it.
    let convo = messages;
    let response: Anthropic.Beta.Messages.BetaMessage | null = null;
    for (let i = 0; i < 4; i++) {
      response = await client.beta.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 5 }],
        messages: convo,
      });
      if (response.stop_reason !== "pause_turn") break;
      convo = [...messages, { role: "assistant", content: response.content }];
    }
    if (!response) throw new Error("no response");
    if (response.stop_reason === "refusal") return json({ error: "Claude couldn't help with that request." }, 422);
    const text = response.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("").trim();
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return json({ error: "Claude's answer wasn't in the expected format. Try again." }, 502);
    return json({ result: JSON.parse(match[0]) });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return json({ error: "The advisor is busy. Try again in a minute." }, 429);
    if (err instanceof Anthropic.APIError) return json({ error: `Claude API error (${err.status ?? "network"})` }, 502);
    if (err instanceof SyntaxError) return json({ error: "Claude's answer wasn't valid JSON. Try again." }, 502);
    return json({ error: "Something went wrong asking Claude." }, 500);
  }
});
