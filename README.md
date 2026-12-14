# MoneyPot

MoneyPot is a web app that runs a ROSCA (rotating savings group) online.

## Demo setup

The demo logins are ava@example.com and ben@example.com, both with the password `moneypot`. Ava has the Demo menu.

The first seed on a deployment creates Ava's and Ben's logins. Reset Demo needs Ava to exist, so run the first seed once on each deployment:

```powershell
npx convex run demoActions:seedFirstRun '{\"minutes\":30}'          # dev
npx convex run demoActions:seedFirstRun '{\"minutes\":30}' --prod   # production
```

Each deployment needs `STRIPE_SECRET_KEY` and the Convex Auth variables (`JWT_PRIVATE_KEY`, `JWKS`, `SITE_URL`) first. After the first seed, use Reset Demo in Ava's Demo menu. A first seed that stopped partway can be run again. Once one has finished, it refuses to run.

## Change log

- **2026-12-10: Convex Auth pinned to 0.0.100.** Convex Auth 2.x needs an email service for email and password, hashes with Argon2id instead of Scrypt, and needs passwords of 10 or more characters. Version 0.0.100 matches the requirements: no email service, sign-up logs the user in, Scrypt, and the demo password works.
- **2026-12-10: Seed follows the SRS.** Ava and Ben each have the saved test card 4000 0000 0000 0077. In Family Savings round 2, Casey has autopay on from her wallet. The build spec said there were no saved cards and that Casey had already paid from her wallet.
- **2026-12-10: Reset Demo sets the payout deadline time.** The build spec had a fixed 11:45 AM Mountain Time payout deadline, but the SRS Demo has Reset Demo set "the payout deadline time, T." Now the app keeps one payout deadline clock time in Mountain Time. It starts at 11:45 AM, and Reset Demo sets it to T's clock time, so every group falls due at T, including groups made during the demo.
- **2026-12-10: "Starting balance" label (seed only).** With the existing labels, no set of money entries gives the seeded wallets: Ben has $150 with no income, and Casey received a $150 pot but has $100. A seed-only "Starting balance" entry makes each wallet add up: Ben +$150, and Casey −$50 after her pot. It shows in the transaction history.
- **2026-12-10: $250 test charge on every seed run.** Each seed, including each Reset Demo, makes a $250 charge with the 0077 card, so the Stripe balance covers the freshly seeded wallets. The charge has no customer and isn't a money entry. Its Stripe ID is saved with the demo clock.
- **2026-12-10: Saved cards on reset.** Ava's and Ben's Stripe customers are reused. Every reset ends with exactly one saved card each, the 0077 card. Any other card is detached (for example a 0341 card added for testing), and a new 0077 card is made if the old one is gone. This replaces "Reset Demo creates their Stripe customers and saved cards each run."
- **2026-12-14: User name rule.** A user name is 1–50 characters, and blank or spaces-only names are rejected, the same as group names. The specs had no rule for user names.
