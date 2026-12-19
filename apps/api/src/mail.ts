import nodemailer from "nodemailer";
import { pool, rows, type Db } from "./db.ts";

export const APP_URL = (process.env.APP_URL ?? "http://localhost:3810").replace(/\/$/, "");
/** Emails are stored with the change that caused them and sent afterwards, so neither can happen without the other. */
export const queueEmail = (db: Db, to: string, subject: string, body: string) => db.query("insert into emails(recipient,subject,body) values($1,$2,$3)", [to, subject, body]);
export const emailTeam = (db: Db, org: string, subject: string, body: string) =>
  db.query("insert into emails(recipient,subject,body) select email,$2,$3 from users where org_id=$1 and active and role<>'viewer'", [org, subject, body]);

const transport = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;
export async function sendEmails(): Promise<void> {
  const due = await rows(pool, "update emails set attempts=attempts+1, next_at=now()+make_interval(mins => (5*power(3,attempts))::int) where id in (select id from emails where sent_at is null and next_at<=now() and attempts<6 order by id limit 20 for update skip locked) returning *");
  for (const m of due) {
    try {
      if (transport) await transport.sendMail({ from: process.env.MAIL_FROM ?? "Leihwerk <no-reply@leihwerk.example>", to: m.recipient, subject: m.subject, text: m.body });
      else if (process.env.NODE_ENV !== "production") console.log(`\n--- email to ${m.recipient} (SMTP_URL is not set, so it is only shown here)\n${m.subject}\n${m.body}\n---`);
      else throw new Error("SMTP_URL is not set");
      await pool.query("update emails set sent_at=now(), body=null, error=null where id=$1", [m.id]); // bodies can hold one-time links
    } catch (e: any) { await pool.query("update emails set error=$2 where id=$1", [m.id, String(e.message).slice(0, 300)]); }
  }
}
