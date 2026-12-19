import { z } from "zod";
import { CATEGORIES, CITIES, distanceSql } from "./catalog.ts";
import { pool, rows } from "./db.ts";
import { AppError } from "./errors.ts";

export const day = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine((d) => { const t = Date.parse(d); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; }, "Not a valid date");
export const city = z.string().refine((c) => Object.hasOwn(CITIES, c), "Please choose a city from the list");
export const BLOCKING = "('requested','confirmed','active','returned','claimed','completed')";
export const searchInput = z.object({ q: z.string().max(100).optional(), category: z.enum(CATEGORIES).optional(), city: city.optional(), km: z.coerce.number().min(1).max(2000).optional(), start: day.optional(), end: day.optional(), max: z.coerce.number().int().optional(), sort: z.enum(["near", "price", "rating"]).default("near") });

export async function searchAssets(q: z.infer<typeof searchInput>, only?: string[]) {
  const p: unknown[] = [], add = (v: unknown) => `$${p.push(v)}`;
  const [lat, lng] = CITIES[q.city ?? "Köln"]!, dist = distanceSql(`${add(lat)}::float8`, `${add(lng)}::float8`);
  const w = ["a.active"];
  if (only) w.push(`a.id = any(${add(only)}::uuid[])`);
  if (q.category) w.push(`a.category=${add(q.category)}`);
  if (q.q) { const t = add(`%${q.q.replace(/[\\%_]/g, "\\$&")}%`); w.push(`(a.title ilike ${t} or a.description ilike ${t} or o.name ilike ${t})`); }
  if (q.max) w.push(`a.day_rate<=${add(q.max)}`);
  if (q.km) w.push(`${dist}<=${add(q.km)}`);
  if (q.start && q.end) {
    if (q.end < q.start) throw new AppError(400, "The end date must not be before the start date");
    w.push(`not exists (select 1 from bookings b where b.asset_id=a.id and b.status in ${BLOCKING} and b.during && daterange(${add(q.start)}::date,${add(q.end)}::date,'[]'))`);
  }
  const sort = { near: "km, a.day_rate", price: "a.day_rate, km", rating: "stars desc nulls last, km" }[q.sort];
  return rows(pool, `select a.id,a.org_id,a.title,a.category,a.description,a.day_rate,a.deposit,(a.instant and o.plan<>'free') instant,o.name owner,o.city,${dist} km,
    (select id from photos ph where ph.asset_id=a.id order by at limit 1) photo,
    (select avg(stars)::float8 from reviews r where r.asset_id=a.id) stars,(select count(*) from reviews r where r.asset_id=a.id) reviews
    from assets a join orgs o on o.id=a.org_id where ${w.join(" and ")} order by ${sort}, a.id limit 60`, p);
}
