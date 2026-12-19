import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Local stand-in for the Claude API. It rejects request shapes that the real API rejects for this model. */
export type Reply = { status: number; error: string } | { content: any[]; stop_reason?: string; usage?: object; model?: string };
export async function fakeClaude(answer: (body: any) => Reply | Promise<Reply>, port = 0) {
  const requests: any[] = [];
  const closed = (s: any): boolean => !s || typeof s !== "object" || ((s.type !== "object" || (s.additionalProperties === false && JSON.stringify(Object.keys(s.properties)) === JSON.stringify(s.required))) && Object.values(s).every(closed));
  const check = (b: any): string | null =>
    b.model !== "claude-opus-5-5" ? "model" : b.thinking || b.temperature !== undefined || b.tool_choice ? "unsupported parameter" : !(b.max_tokens > 0) ? "max_tokens"
      : b.messages?.[0]?.role !== "user" ? "first message must be user" : b.messages.at(-1).role !== "user" ? "prefill is not supported" : !closed(b.output_config?.format?.schema) || !(b.tools ?? []).every((t: any) => closed(t.input_schema)) ? "schema must be closed"
      : b.messages.some((m: any, i: number) => Array.isArray(m.content) && m.role === "assistant" && m.content.some((c: any) => c.type === "tool_use" && !b.messages[i + 1]?.content?.some?.((r: any) => r.type === "tool_result" && r.tool_use_id === c.id))) ? "tool_use without tool_result" : null;
  const server = createServer((req, res) => {
    const parts: Buffer[] = []; req.on("data", (d) => parts.push(d)); req.on("end", async () => {
      const body = JSON.parse(Buffer.concat(parts).toString()), bad = check(body); requests.push(body);
      const r: Reply = bad ? { status: 400, error: bad } : await answer(body), head = { "content-type": "application/json" };
      if ("status" in r) return res.writeHead(r.status, { ...head, "x-should-retry": "false" }).end(JSON.stringify({ type: "error", error: { type: "api_error", message: r.error } }));
      res.writeHead(200, head).end(JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: r.model ?? body.model, stop_sequence: null, stop_reason: r.stop_reason ?? (r.content.some((c) => c.type === "tool_use") ? "tool_use" : "end_turn"), content: r.content, usage: r.usage ?? { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }));
    });
  });
  await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, close: () => new Promise((ok) => { server.close(ok); server.closeAllConnections(); }) };
}
export const json = (x: unknown) => ({ content: [{ type: "text", text: JSON.stringify(x) }] });
export const tool = (name: string, input: object) => ({ content: [{ type: "tool_use", id: `toolu_${Math.random().toString(36).slice(2)}`, name, input }] });
