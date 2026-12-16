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

## Card payments setup

Card payments need three Stripe values, all from the same sandbox:

| Name | Where it goes |
| --- | --- |
| `STRIPE_SECRET_KEY` | Each Convex deployment's environment variables |
| `STRIPE_WEBHOOK_SECRET` | Each Convex deployment's environment variables. Dev and production have different ones. |
| `VITE_STRIPE_PUBLISHABLE_KEY` | `.env.local` and Vercel. It's meant for the browser, so it isn't a secret. |

- **Production**, all three done on 2026-12-14:
  1. Stripe has a webhook endpoint at `https://blessed-parrot-906.convex.site/stripe/webhook`, for the event `payment_intent.succeeded` only.
  2. That endpoint's signing secret is `STRIPE_WEBHOOK_SECRET` in Convex production.
  3. `VITE_STRIPE_PUBLISHABLE_KEY` is in Vercel (Production). Redeploy after changing it, because it's built into the page.
- **Dev:** run the command below and keep it running while paying by card. It prints dev's `STRIPE_WEBHOOK_SECRET`.

```powershell
stripe listen --events payment_intent.succeeded --forward-to https://<dev deployment>.convex.site/stripe/webhook
```

If dev and production share a sandbox, each also receives the other's events. MoneyPot ignores a payment it doesn't know.

## Video setup

Announcement Room video needs `ZEGOCLOUD_APP_ID` and `ZEGOCLOUD_SERVER_SECRET` (32 characters) in each Convex deployment's environment variables. The secret stays in Convex: a Convex action builds each room token. Without them, the room works without video.

## Change log

- **2026-12-10: Convex Auth pinned to 0.0.100.** Convex Auth 2.x needs an email service for email and password, hashes with Argon2id instead of Scrypt, and needs passwords of 10 or more characters. Version 0.0.100 matches the requirements: no email service, sign-up logs the user in, Scrypt, and the demo password works.
- **2026-12-10: Seed follows the SRS.** Ava and Ben each have the saved test card 4000 0000 0000 0077. In Family Savings round 2, Casey has autopay on from her wallet. The build spec said there were no saved cards and that Casey had already paid from her wallet.
- **2026-12-10: Reset Demo sets the payout deadline time.** The build spec had a fixed 11:45 AM Mountain Time payout deadline, but the SRS Demo has Reset Demo set "the payout deadline time, T." Now the app keeps one payout deadline clock time in Mountain Time. It starts at 11:45 AM, and Reset Demo sets it to T's clock time, so every group falls due at T, including groups made during the demo.
- **2026-12-10: "Starting balance" label (seed only).** With the existing labels, no set of money entries gives the seeded wallets: Ben has $150 with no income, and Casey received a $150 pot but has $100. A seed-only "Starting balance" entry makes each wallet add up: Ben +$150, and Casey −$50 after her pot. It shows in the transaction history.
- **2026-12-10: $250 test charge on every seed run.** Each seed, including each Reset Demo, makes a $250 charge with the 0077 card, so the Stripe balance covers the freshly seeded wallets. The charge has no customer and isn't a money entry. Its Stripe ID is saved with the demo clock.
- **2026-12-10: Saved cards on reset.** Ava's and Ben's Stripe customers are reused. Every reset ends with exactly one saved card each, the 0077 card. Any other card is detached (for example a 0341 card added for testing), and a new 0077 card is made if the old one is gone. This replaces "Reset Demo creates their Stripe customers and saved cards each run."
- **2026-12-14: User name rule.** A user name is 1–50 characters, and blank or spaces-only names are rejected, the same as group names. The specs had no rule for user names.
- **2026-12-14: Cards only.** The Payment Element can show Link, Apple Pay and Google Pay even when a payment allows only cards, so all three are turned off.
- **2026-12-14: Late card security deposits.** The build spec sent a card security deposit to the user's wallet when the group had started or been cancelled. The same rule now covers every case where the card succeeds but the user can't create or join: they're already in 5 groups, they're already a member, or they're Frozen.
- **2026-12-14: How a late security deposit is recorded.** Two money entries in the user's own transaction history: "Security deposit" from the card, then "Refund" to the wallet. The group ledger doesn't show them, because the user never became a member.
- **2026-12-14: A card security deposit that succeeds after a decline.** If a user declines an invite in one tab while their card payment goes through in another, they aren't added and the money goes to their wallet, recorded like the other late security deposits.
- **2026-12-14: One open card payment per contribution.** The build spec says no member is ever charged twice, but not how. A contribution has at most one open card payment. Paying it from the wallet first closes that card payment at Stripe. If the card had already succeeded, the contribution is recorded as paid by card and the wallet isn't used. If Stripe can't close it, the wallet payment is refused and no money moves.
- **2026-12-14: When the 2-day reminder is sent.** The build spec says "2 days before the payout day" without a time. It's sent at the payout deadline's clock time, 2 calendar days earlier in Mountain Time, to every member still Unpaid, including members with autopay on.
- **2026-12-14: Stripe can't be reached at the payout deadline.** The specs didn't say what happens. The payout deadline waits and tries again every minute, and nobody is marked Missed in the meantime.
- **2026-12-14: Late card debt repayments.** If the amount owed has changed by the time a card debt repayment succeeds (for example, a pot repaid part of it first), the full card amount goes to the payer's wallet, and anything still owed stays owed. It's two money entries in the payer's own transaction history: "Debt repayment" from the card, then "Refund" to the wallet. Neither is linked to the debt or its group.
- **2026-12-14: Autopay label in the group ledger.** The SRS and the build spec disagreed. The group ledger will show "Contribution · autopay", as the SRS says. It's built with SR1 (Autopay).
- **2026-12-14: "Security deposit" as a source.** The build spec lists card and wallet as transaction history sources. A contribution paid from a security deposit shows "Security deposit" as its source.
- **2026-12-14: Advance Time built earlier.** Advance Time moved from build order item 6 to item 4, because the payout deadline can't be checked on the deployed app without it. Item 6 keeps the Payout Deadline tool and the full must-have run.
- **2026-12-14: Rounds in the group ledger.** "Contribution" and "Contribution paid from security deposit" show their round, for example "Contribution · Round 2". The transaction history is unchanged.
- **2026-12-14: Changed values.** This replaces build spec section 6 "Showing changes". Values no longer count up or down or show the old and new values together. The new value shows at once, with the brief highlight. The short confirmation messages stay.
- **2026-12-16: Only statuses highlight.** This replaces build spec section 6 "Showing changes" again. A changed money amount (wallet, group balance, full pot, debts) or count ("X of Y paid", "X of Y joined") shows its new value at once with no highlight. Status changes keep the brief highlight. The short confirmations stay.
- **2026-12-16: A withdrawal with no clear answer from Stripe stays Pending.** The build spec covers success (Complete) and refusal (Refused, with "Withdrawal returned"), but not a Stripe call that gets no clear answer. In that case the withdrawal stays Pending, and the wallet isn't restored. The every-minute safety check tries it again with the same idempotency key until Stripe says Complete or Refused, the same as the payout deadline when Stripe can't be reached.
- **2026-12-16: Build order item 6 changed.** The Payout Deadline tool is dropped (it was never built). The full must-have run moves to the end, after SR6 (Announcement Room), as one run of the exact SRS Demo.
- **2026-12-16: Autopay card choice.** A user can have more than one saved card. With a card source, the member picks which saved card autopay charges. With one saved card, it's picked for them.
- **2026-12-16: When new payout requests close.** The build spec says "one day before the payout day" without a time. New requests close one calendar day before the payout day, at the payout deadline's clock time in Mountain Time (for a round due Day 7 at T, Day 6 at T). Across a daylight saving change, that isn't exactly 24 hours.
- **2026-12-16: A new request after a cancel.** "One open request per round" limits only open requests. After a request is cancelled, any member who can request may make a new one in the same round, before the cutoff. Votes on the cancelled request don't carry over.
- **2026-12-16: Payout request reason length.** The reason is 1–200 characters after trimming spaces. Blank or spaces-only reasons are rejected.
- **2026-12-16: Autopay settings.** Autopay can be turned on, changed or turned off while the group is Active and before the current round's payout deadline, and the setting carries over to later rounds. "Saved card" and "Wallet, then saved card" need a saved card. Without one, they're shown disabled with a tip, and the server refuses them.
- **2026-12-16: Autopay labels.** The group ledger shows "Contribution · Round N · autopay" (this joins the earlier "Contribution · autopay" and round entries). The transaction history shows "Contribution · autopay" with the real source (Wallet or Card) in the Source column, matching the SRS Demo's "(autopay)".
- **2026-12-16: Announcement Room chat and bursts.** A chat message is 1–200 characters after trimming spaces; blank messages are rejected. There are five emoji bursts, as in Figure 15: 🎉 👏 🙌 💛 🔥. Members can tap them as fast as they like; the server quietly drops any over 5 bursts a second per member, with no message. The chat shows "[name] joined" once per member per room, and "[name] is the round N recipient" at the reveal.
- **2026-12-16: Announcement Room without video first.** SR6 is built without ZEGOCLOUD. Joined members show as picture bubbles where the video tiles would be. Video comes later only if time allows.
- **2026-12-16: Announcement Room video.** This replaces "Announcement Room without video first." Video uses the ZEGOCLOUD Video Conference Kit. Members join at once with mic and camera off and turn them on with the kit's buttons. Camera-off members show as initials bubbles. The video tiles fill the space between the countdown and the chat. A room token comes from Convex, only for a member while the room is open, and expires when the room closes on MoneyPot's clock. If video can't start, the room works as before with picture bubbles.
- **2026-12-16: The video kit's buttons stay in English.** The kit's own buttons (mic, camera, settings, hang up) are third-party text, like the Stripe card form, and stay in English. All of MoneyPot's own room text is translated.
- **2026-12-16: The video kit's hang-up button.** The kit has no option to hide it, so it does the same as Leave: it ends the call for that member and goes back to the group page.
- **2026-12-16: Announcement Room video look.**
  - The video tiles match the room (Figure 15): no box of their own, our rounded outline, video filling each tile, and small round controls (mic, camera, hang up; on a phone also the camera flip) under the tiles.
  - The kit's "⋯" button is hidden. It held the kit's camera and microphone settings, so the browser's default camera and microphone are used.
  - From the reveal until the room closes, the recipient's video tile has the gold frame and a "👑 Recipient" tab, camera on or off. (Replaced by the crown below.)
  - The chat feed takes only the height its lines need (up to the same maximum as before), so the video reaches down to the chat.
- **2026-12-16: "Tap for sound" in the Announcement Room.** When the browser blocks sound until a tap (iPhone Safari), the room shows its own "Tap for sound" button over the video instead of the kit's white "Resume" box. Tapping it runs the kit's resume, and the button goes away.
- **2026-12-16: Crown on the recipient's video tile.** The "👑 Recipient" tab is gone. As before video, the recipient's tile has the gold frame and the crown sitting on its top edge, on every screen from the reveal until the room closes, camera on or off. The crown is drawn by the room above the video, placed from the tile's position and moved with it when the layout or window changes.
- **2026-12-16: Goal title.** A goal title is 1–40 characters after trimming spaces, the same as a group name. A blank or spaces-only title means no goal.
- **2026-12-16: Goal icon.** A goal always has a title and an icon. The icon picker starts on "Savings", so a member who types only a title still gets an icon.
- **2026-12-16: Changing a goal.** A member can set, change or remove their own goal from the group page while the group is Joining or Active. Once the group is Completed or Cancelled, goals are locked. The goal card's Edit button follows the same rule.
- **2026-12-16: No goal in the members list.** A member with no goal shows "No goal set".
- **2026-12-16: Goal card without a goal.** A member who received the pot but has no goal still sees the goal card panel. While the group is Active, it offers Set goal. Once the group is Completed, it says there's no goal card, because goals are locked.
- **2026-12-16: Received the pot.** The goal card is offered to the recipient of any processed round, whatever the pot's size: a smaller pot, one that repaid debts, or a $0 pot.
- **2026-12-16: The 0341 card is checked in the automated tests only.** Stripe declines the payment that would save a 0341 card, and MoneyPot has no screen that saves a card without paying, so a 0341 card can't become a saved card on the live site. The convex-test tests cover a failed card autopay.
- **2026-12-16: Language at sign-up and login.** The language on screen at sign-up (picked from the globe or detected from the browser) is saved to the new account. At login, a language saved on the account wins over the one on screen. An account with no saved language keeps the screen's language until the user picks one.
- **2026-12-16: Stored text in the viewer's language.** Notifications, money labels and group history are stored as a kind plus raw values, and translated when shown, so they appear in the viewer's current language. Text users type (names, group names, payout request reasons) shows as typed.
- **2026-12-16: Dates and money in every language.** Money always shows as $150.00, because every amount is USD. Dates use en-US numbers and times, with month and weekday names and their order from the translation file, because most browsers have no Tongan date format. Tongan puts the day first, for example "Fal, 4 Tīs, 7:00 PM MST".
