import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { currentUser, requireUser } from "./auth.ts";
import { one, pool, tx } from "./db.ts";
import { AppError, notFound } from "./errors.ts";
import { publish } from "./live.ts";

export const MAX_PHOTO = 4 * 1024 * 1024, PER_STAGE = 8, PER_LISTING = 5;
export type Mime = "image/jpeg" | "image/png" | "image/webp";
/** Trust the bytes, not the header the client sent. */
export function sniff(b: Buffer): Mime | null {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}
const WHEN = { handover: ["confirmed", "active"], return: ["active", "returned", "claimed"] };
const id = z.object({ id: z.string().uuid() });

export function registerPhotos(app: FastifyInstance) {
  app.addContentTypeParser(["image/jpeg", "image/png", "image/webp"], { parseAs: "buffer", bodyLimit: MAX_PHOTO }, (_r, body, done) => done(null, body));
  const read = (body: unknown) => {
    const mime = Buffer.isBuffer(body) ? sniff(body) : null;
    if (!mime) throw new AppError(415, "Please upload a JPEG, PNG or WebP image");
    return { bytes: body as Buffer, mime };
  };
  app.post("/api/fleet/:id/photos", async (req, reply) => {
    const u = await requireUser(req), a = id.parse(req.params).id, f = read(req.body);
    return reply.code(201).send(await tx(async (db) => {
      if (!(await one(db, "select 1 from assets where id=$1 and org_id=$2 for update", [a, u.orgId]))) throw notFound("Machine");
      if ((await one(db, "select count(*) n from photos where asset_id=$1", [a]))!.n >= PER_LISTING) throw new AppError(409, `A listing can have ${PER_LISTING} photos`);
      return one(db, "insert into photos(asset_id,stage,org_id,mime,bytes) values($1,'listing',$2,$3,$4) returning id", [a, u.orgId, f.mime, f.bytes]);
    }));
  });
  app.delete("/api/photos/:id", async (req) => {
    const u = await requireUser(req), r = await pool.query("delete from photos where id=$1 and org_id=$2 and stage='listing'", [id.parse(req.params).id, u.orgId]);
    if (!r.rowCount) throw notFound("Photo");
    return { ok: true };
  });
  app.post("/api/bookings/:id/photos/:stage", async (req, reply) => {
    const u = await requireUser(req), { id: bid, stage } = id.extend({ stage: z.enum(["handover", "return"]) }).parse(req.params), f = read(req.body);
    return reply.code(201).send(await tx(async (db) => {
      const b = await one(db, "select * from bookings where id=$1 and (owner_org=$2 or renter_org=$2) for update", [bid, u.orgId]);
      if (!b) throw notFound("Booking");
      if (!WHEN[stage].includes(b.status)) throw new AppError(409, `You can't add ${stage} photos to this booking now`);
      // Counted per company, so one side can't use up the other's space for evidence.
      if ((await one(db, "select count(*) n from photos where booking_id=$1 and stage=$2 and org_id=$3", [bid, stage, u.orgId]))!.n >= PER_STAGE) throw new AppError(409, `You can add ${PER_STAGE} photos for each step`);
      const p = await one(db, "insert into photos(booking_id,stage,org_id,mime,bytes) values($1,$2,$3,$4,$5) returning id", [bid, stage, u.orgId, f.mime, f.bytes]);
      await publish(db, [b.owner_org, b.renter_org], { type: "booking", id: bid });
      return p;
    }));
  });
  app.get("/api/photos/:id", async (req, reply) => {
    const p = await one(pool, "select p.mime,p.bytes,p.stage,b.owner_org,b.renter_org from photos p left join bookings b on b.id=p.booking_id where p.id=$1", [id.parse(req.params).id]);
    if (!p) throw notFound("Photo");
    if (p.stage !== "listing") { const u = await currentUser(req); if (!u || (!u.admin && u.orgId !== p.owner_org && u.orgId !== p.renter_org)) throw notFound("Photo"); }
    return reply.header("content-type", p.mime).header("x-content-type-options", "nosniff").header("cache-control", p.stage === "listing" ? "public, max-age=3600" : "private, no-store").send(p.bytes);
  });
}
