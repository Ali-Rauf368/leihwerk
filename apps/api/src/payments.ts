/**
 * Payment provider boundary. This build ships a simulator; a real provider (Stripe Connect, Mollie, Adyen)
 * implements the same two calls. `key` is the idempotency key to pass on to the provider.
 */
export interface Payments {
  charge(r: { card: string; amount: number; hold: number; key: string; fromHold?: boolean }): Promise<{ ok: true } | { ok: false; reason: string }>;
  refund(r: { amount: number; key: string }): Promise<{ ok: boolean }>;
}
export const CARDS = ["test_ok", "test_declined", "test_limit"] as const;
export const payments: Payments = {
  async charge({ card, amount, hold, fromHold }) {
    if (fromHold) return { ok: true }; // already authorised when the booking was confirmed
    if (card === "test_declined") return { ok: false, reason: "card declined" };
    if (card === "test_limit" && amount + hold > 1_000_00) return { ok: false, reason: "card limit exceeded" };
    return { ok: true };
  },
  async refund() { return { ok: true }; },
};
