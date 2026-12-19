/** Calendar dates are "YYYY-MM-DD" strings. Rentals are whole days, both ends included. */
export type Day = string;
const MS = 86_400_000;
export const addDays = (d: Day, n: number): Day => new Date(Date.parse(d) + n * MS).toISOString().slice(0, 10);
export const diffDays = (from: Day, to: Day): number => Math.round((Date.parse(to) - Date.parse(from)) / MS);
export const rentalDays = (start: Day, end: Day): number => diffDays(start, end) + 1;
/** The business day in Germany for an instant, whatever the server's own timezone is. */
export const berlinDay = (at: Date): Day => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(at);
