import { buildApp } from "./app.ts";
import { renewSubscriptions } from "./billing.ts";
import { sendEmails } from "./mail.ts";
import { deliver } from "./webhooks.ts";
import { sweep } from "./bookings.ts";
import { migrate, pool } from "./db.ts";
import { listen, stopLive } from "./live.ts";

await migrate();
const app = await buildApp({ logger: true });
await listen();
await app.listen({ port: Number(process.env.PORT ?? 4810), host: process.env.HOST ?? "127.0.0.1" });

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try { await sweep(); await renewSubscriptions(); } catch (e) { app.log.error(e, "background jobs failed"); } finally { running = false; }
}
void tick();
const timer = setInterval(tick, 60_000);
let sending = false;
const outbox = setInterval(async () => {
  if (sending) return;
  sending = true;
  try { await Promise.all([sendEmails(), deliver()]); } catch (e) { app.log.error(e, "sending failed"); } finally { sending = false; }
}, 3_000);
for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, async () => { clearInterval(timer); clearInterval(outbox); await stopLive(); await app.close(); await pool.end(); process.exit(0); });
