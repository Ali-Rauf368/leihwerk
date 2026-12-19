# Leihwerk business model

**Status:** working hypothesis. The numbers below are assumptions, not market research. The figures in the demo dashboard are fictional.

## The problem

Building firms own machines that stand idle between jobs, while firms nearby rent the same machines from large rental companies. Renting between firms rarely happens because of three worries: whether the machine is really available, whether the money arrives, and who pays for damage. Leihwerk takes over all three.

## Customers

- **Owners:** small and mid-sized building firms with a yard, and local rental companies that want more bookings.
- **Renters:** trades and building firms that need a machine for days, not months.

Many firms are both, which makes each new customer worth more.

## Revenue

| Plan | Every 30 days | Commission | Active listings | AI requests | API and webhooks |
|---|---|---|---|---|---|
| Starter | €0 | 15% | 3 | 20 | No |
| Pro | €79 | 10% | 25 | 200 | No |
| Fleet | €299 | 6% | Unlimited | 1,000 | Yes |

Renters add a 5% service fee and, if they want it, protection at 8%. 70% of the protection premium goes to an insurer.

**When a plan pays off for the owner:** Pro beats Starter from €1,580 of rentals a month (€79 ÷ 5%). Fleet beats Pro from €5,500 (€220 ÷ 4%). The app tells owners when another plan would be cheaper. That costs some commission, but gives an owner less reason to leave.

All prices exclude VAT. API access is kept for Fleet because a customer whose own software is connected has a reason to stay, and rental companies are the ones who need it.

Extensions and late days raise the value of a rental at no extra cost to win a customer. Commission applies to both.

## What the AI features are for

| Feature | Business reason |
|---|---|
| Job planner | Renters who don't know which machine they need still book |
| Listing writer | Less effort to list, so more machines on offer |
| Damage check | Less staff time per contested claim |
| Business questions | Faster answers for the team |

**Cost:** a request that uses 10,000 input and 1,000 output tokens costs about US$0.06 at list price ($4 and $20 per million tokens). At that size, a Pro owner using all 200 requests would cost about US$12 a month, against €79 in subscription. A Fleet owner using all 1,000 would cost about US$60, against €299. Real sizes will differ: check the cost table on the Business page after the first weeks and adjust the limits. These costs are not in the planning model below.

## Example: a €460 rental from a Pro owner, with protection

| | |
|---|---|
| Commission, 10% | €46.00 |
| Service fee, 5% | €23.00 |
| Protection, 30% of €36.80 | €11.04 |
| Payment costs, 1.4% of €618.56 (with VAT) + €0.25 | −€8.91 |
| **Left for Leihwerk** | **€71.13** |

## Plan at the default assumptions

| | |
|---|---|
| Contribution per owner and month | €137 |
| Cost to win an owner | €600, recovered in 4.4 months |
| Lifetime value to acquisition cost | 5.7× |
| Fixed costs | €32,000 a month |
| Profitable from | Month 21 |
| Cash needed until then | About €409,000 of €900,000 |

These assume 1.5 rentals per owner and month, €460 per rental, 4% of owners leaving each month, and 15 new owners in month 1, growing 6% a month. Every value can be changed in the planning model on the Business page.

## Biggest risks

1. **Firms meet here, then deal directly.** Escrow, deposits and protection only exist on the platform, and commission falls for heavy users.
2. **Too few machines nearby.** Start in one region (Köln, Bonn, Düsseldorf) and win owners before renters.
3. **Wrong AI advice.** A bad damage reading could cost a customer money, so staff always decide. Measure how often they disagree with it.
4. **Damage and liability.** Protection needs a real insurer contract. Until then it must not be sold.
5. **Regulation.** Photos and chat text go to an AI provider, which the privacy notice must cover. Holding customer money needs a licensed payment provider. Get legal advice on this, on VAT and on rental terms before launch.

## What to test first

| Question | Test | Good sign |
|---|---|---|
| Will owners list? | Visit 30 firms in one city | 10 list at least one machine |
| Will renters pay 5% extra? | 20 rentals handled by hand | Fewer than 3 drop out over the fee |
| Do they come back? | Follow those renters for 60 days | 40% rent again |
