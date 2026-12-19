import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { PLANS, type PlanId } from "@leihwerk/core";
import type { z } from "zod";
import type { Actor } from "../bookings.ts";
import { one, pool, tx, type Db } from "../db.ts";
import { AppError } from "../errors.ts";

export const MODEL = "claude-opus-5-5";
/** US$ per million tokens. Unknown models (a future fallback) are costed at the highest rate here, never too low. */
const PRICES: Record<string, { in: number; out: number; read: number; write: number }> = { "claude-opus-5-5": { in: 4, out: 20, read: 0.2, write: 5 } };
const HIGHEST = { in: 10, out: 50, read: 1, write: 12.5 };
const dailyBudget = () => Number(process.env.AI_DAILY_BUDGET_USD ?? 20) * 1e6;
const MAX_TURNS = 8;

export const aiEnabled = () => process.env.AI_DISABLED !== "1" && Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE || existsSync(join(process.env.ANTHROPIC_CONFIG_DIR ?? join(homedir(), ".config", "anthropic"), "configs")));
export const aiUsed = async (db: Db, org: string): Promise<number> =>
  (await one<{ n: number }>(db, "select count(*) n from ai_calls where org_id=$1 and metered and at > now()-interval '30 days' and (status='ok' or (status='running' and at > now()-interval '10 minutes'))", [org]))!.n;

/** Reserves one request before any money is spent, so parallel requests can't slip past the plan limit. */
async function reserve(actor: Actor, feature: string, metered: boolean): Promise<number> {
  return tx(async (db) => {
    const o = (await one<{ plan: PlanId }>(db, "select plan from orgs where id=$1 for update", [actor.orgId]))!, plan = PLANS[o.plan];
    if (metered && (await aiUsed(db, actor.orgId)) >= plan.aiRequests) throw new AppError(429, `You have used the ${plan.aiRequests} AI requests that ${plan.name} includes every 30 days.`);
    const spent = (await one<{ c: number }>(db, "select coalesce(sum(cost_microusd),0)::bigint c from ai_calls where at > now()-interval '1 day'"))!.c;
    if (spent >= dailyBudget()) throw new AppError(503, "The assistant has reached its limit for today. Please try again tomorrow.");
    return (await one<{ id: number }>(db, "insert into ai_calls(org_id,user_id,feature,metered) values($1,$2,$3,$4) returning id", [actor.orgId, actor.userId, feature, metered]))!.id;
  });
}

export interface Tool { name: string; description: string; schema: Record<string, unknown>; run: (input: unknown) => Promise<unknown> }
export interface Job<T> {
  actor: Actor; feature: string; metered: boolean; effort: "low" | "medium" | "high"; system: string;
  messages: Anthropic.Beta.BetaMessageParam[]; tools?: Tool[];
  output: { schema: Record<string, unknown>; parse: z.ZodType<T, z.ZodTypeDef, unknown> };
}
/** Runs Claude with tools until it returns the structured answer. Every attempt is recorded with its real token cost. */
export async function ask<T>(job: Job<T>): Promise<T> {
  if (!aiEnabled()) throw new AppError(503, "The AI features are not set up on this server yet.");
  const call = await reserve(job.actor, job.feature, job.metered);
  const u = { input: 0, output: 0, read: 0, write: 0, cost: 0, model: MODEL };
  let ok = false;
  try { const out = await loop(job, u); ok = true; return out; }
  catch (e) { throw translate(e); }
  finally {
    await pool.query("update ai_calls set status=$2,model=$3,input=$4,output=$5,cache_read=$6,cache_write=$7,cost_microusd=$8 where id=$1", [call, ok ? "ok" : "failed", u.model, u.input, u.output, u.read, u.write, Math.ceil(u.cost)]).catch((e) => console.error("could not record AI usage", e));
  }
}
async function loop<T>(job: Job<T>, u: { input: number; output: number; read: number; write: number; cost: number; model: string }): Promise<T> {
  const client = new Anthropic({ timeout: 90_000, maxRetries: 1 }), messages = [...job.messages], tools = job.tools ?? [];
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const r = await client.beta.messages.create({
      model: MODEL, max_tokens: 16_000, system: job.system, messages,
      ...(tools.length ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Beta.BetaTool.InputSchema, strict: true })) } : {}),
      output_config: { effort: job.effort, format: { type: "json_schema", schema: job.output.schema } },
      cache_control: { type: "ephemeral" },
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", // a declined request is retried on another Claude model
    });
    const p = PRICES[r.model] ?? HIGHEST, s = r.usage, read = s.cache_read_input_tokens ?? 0, write = s.cache_creation_input_tokens ?? 0;
    u.model = r.model; u.input += s.input_tokens; u.output += s.output_tokens; u.read += read; u.write += write;
    u.cost += s.input_tokens * p.in + s.output_tokens * p.out + read * p.read + write * p.write;

    if (r.stop_reason === "refusal") throw new AppError(422, "The assistant can't help with this request.");
    if (r.stop_reason === "max_tokens") throw new AppError(502, "The answer became too long. Please ask for something smaller.");
    messages.push({ role: "assistant", content: r.content as Anthropic.Beta.BetaContentBlockParam[] });
    if (r.stop_reason === "pause_turn") continue;
    const calls = r.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (!calls.length) {
      const text = r.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");
      let json: unknown; try { json = JSON.parse(text); } catch { throw new AppError(502, "The assistant's answer could not be read. Please try again."); }
      const out = job.output.parse.safeParse(json);
      if (!out.success) throw new AppError(502, "The assistant's answer was incomplete. Please try again.");
      return out.data;
    }
    const content = await Promise.all(calls.map(async (c): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
      const t = tools.find((x) => x.name === c.name);
      try { if (!t) throw new AppError(400, "Unknown tool"); return { type: "tool_result", tool_use_id: c.id, content: JSON.stringify(await t.run(c.input)) }; }
      catch (e: any) {
        const known = e instanceof AppError || e?.name === "ZodError";
        if (!known) console.error(`tool ${c.name} failed`, e);
        return { type: "tool_result", tool_use_id: c.id, is_error: true, content: known ? e.message : "The tool failed" };
      }
    }));
    messages.push({ role: "user", content });
  }
  throw new AppError(502, "The assistant needed too many steps. Please ask for something more specific.");
}
function translate(e: unknown): unknown {
  if (e instanceof AppError) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) { console.error("Claude credentials were rejected:", e.message); return new AppError(503, "The AI features are not set up correctly on this server."); }
  if (e instanceof Anthropic.RateLimitError) return new AppError(503, "The assistant is busy. Please try again in a minute.");
  if (e instanceof Anthropic.APIConnectionError) return new AppError(503, "The assistant can't be reached. Please try again.");
  if (e instanceof Anthropic.APIError) { console.error("Claude API error", e.status, e.message); return new AppError(502, "The assistant failed. Please try again."); }
  if (e instanceof Anthropic.AnthropicError) { console.error("Claude client error:", e.message); return new AppError(503, "The AI features are not set up correctly on this server."); }
  return e;
}
