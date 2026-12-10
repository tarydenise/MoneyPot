# MoneyPot

MoneyPot is a web app that runs a ROSCA (rotating savings group) online.

## Change log

- **2026-12-10: Convex Auth pinned to 0.0.100.** Convex Auth 2.x needs an email service for email and password, hashes with Argon2id instead of Scrypt, and needs passwords of 10 or more characters. Version 0.0.100 matches the requirements: no email service, sign-up logs the user in, Scrypt, and the demo password works.
- **2026-12-10: Seed follows the SRS.** Ava and Ben each have the saved test card 4000 0000 0000 0077. In Family Savings round 2, Casey has autopay on from her wallet. The build spec said there were no saved cards and that Casey had already paid from her wallet.
