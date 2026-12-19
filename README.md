# SplitLedger

A local React and Express demo of a double-entry wallet on MySQL 8.4. All INR is simulated. No payment provider or real account is involved.

## Run locally

Use Node.js 24.22 or later in the 24.x line, npm, and Docker Compose v2+ with Linux containers. The optional browser test uses installed Google Chrome. Run these from the project root with Docker running.

```sh
npm ci
docker compose up -d --wait
npm run migrate
npm run seed
npm run build
npm start
```

Open [127.0.0.1:3000](http://127.0.0.1:3000). Choose **Create an account** to register or **Try it out** for the original four users. Only the demo shows an account switcher. Read the [full interview guide](SplitLedger-Interview.pdf), [interactive practice version](SplitLedger-Interview.html) or [short notes](INTERVIEW.md) for a walkthrough and practice questions. For frontend development keep the API running and run `npm run dev` in another terminal. Vite proxies /api to Express.

**Resetting the demo** — Stop the API before repeating `npm run seed`. It drops and recreates the app tables in `splitledger`, **including registered accounts, sessions, groups and history**. Run it only on a fresh setup or when you intend to reset everything. Migration alone is repeatable and preserves rows. Docker runs db/init.sql only on first initialization of its named volume. `docker compose down` stops MySQL and keeps that volume. Port 3307 is bound to loopback.

## Optional sample data

Run `npm run examples` after seeding to add Goa weekend and Flatmates to the demo. To also populate a registered wallet, pass its numeric wallet ID, for example `npm run examples -- 5`. Find your wallet ID by expanding the opening transfer in Transaction History. This adds synthetic friends with no usable login, an incoming request and six bills per directory. The script skips creators who already have a Goa weekend group. It checks existing user balances and ledger reconciliation before commit. Sample history remains after rerunning the script. Use the original seed alone for the exact ₹220 interview walkthrough.

## Accounts and sessions

1. Register a name, an email and a 12–128 character test password. The account starts with ₹100 in simulated INR funded from wallet 0. Use a second browser profile or sign out and register another account to try invitations. Registered users can see one another's display names. Exact email search is available, without exposing a list of addresses.
2. Choose Friends, find the second account and send a request. The recipient can refresh Friends to accept or reject it. Acceptance makes both users eligible to add each other to groups. Direct transfers work between users in the same directory, including non-friends.
3. Use the exit button in the header to sign out. Reloading with an active session restores the wallet. A session expires eight hours after issue. Expired sessions fail the next protected API call. The browser and API share one origin.

[server/auth.js](server/auth.js) uses Node 24’s async Argon2id with a random 16-byte salt, 19 MiB memory, two passes and one lane. The parameters follow the [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). The browser receives a random 32-byte session token in an HttpOnly SameSite=Strict cookie. MySQL stores its SHA-256 digest. Production mode sets Secure and requires HTTPS. Login and registration share a ten-attempt, one-minute fixed window per IP, including successful requests. Demo access is public for IDs 1–4 and isolated from registered users (IDs 5+). [db/003.sql](db/003.sql) holds the account, session, throttle and invitation tables.

## Friends and groups

For an existing installation, stop the server, run `npm run migrate` and `npm run build`, then restart with `npm start`. Skip seeding to keep existing bills and wallet data.

1. Sign in as Rohan. In **Friends**, search for Meera or `meera@splitledger.test` and click Request. Switch to Meera, accept in Friends and switch back to Rohan. Rohan and Atharva start as friends. Send opens the wallet with the friend selected. The two amounts shown per friend are outstanding shares across shared groups. Direct sends leave shares unchanged.
2. In **Groups**, create Goa trip with Meera and Atharva. Every creator is automatically included. Expand a group to see what each member owes and is owed. The creator can add friends or remove members with no open obligations in that group. Atharva owns the original Friends group.
3. Choose **View bills**, deselect Atharva, and record a ₹40 taxi. Rohan and Meera each have a ₹20 share. Switch to Meera, choose Goa trip in **Group Bills**, then pay the share. Newly added members can see the group’s past bills. Only selected participants have shares.

[server/groups.js](server/groups.js) implements the account and membership rules. [db/002.sql](db/002.sql) creates the new tables. The guarded ALTER in db/setup.js adds active membership and the group foreign key to existing installations. Create-bill and member-change transactions lock the group row before reading the current membership. A removal checks both sides of outstanding shares. Settlement can only clear a debt, so concurrent removal can safely decline while payment is pending. Inactive memberships retain foreign keys for historical bills and are excluded from current access checks.

## Tests

With MySQL running, execute these commands one at a time. Each starts its own HTTP server. Both suites rebuild the same dedicated `splitledger_test` schema, using a separate MySQL user whose grants are limited to that schema. The demo can stay open.

```sh
npm test
npm run race
npm run e2e
```

The first command runs the integration suite. The second runs just the ₹100 race. The third rebuilds React and runs Playwright in headless Chrome, saving desktop and mobile screenshots under test-results/.

## 90-second interview demo

1. **0–25 seconds** — Run `npm run race`. Two HTTP requests try to spend ₹80 each from Rohan’s ₹100 in the test database. Point to the 200, the 422 and the final 2,000 paise. Either recipient can win. The second transaction sees the committed ₹20 after it gets the wallet lock.
2. **25–50 seconds** — In the seeded demo select Rohan. Show ₹100 and open Group Bills. Atharva paid the ₹220 dinner outside the wallet. His ₹55 is covered and the other three members owe him ₹55 each. The bill only records obligations.
3. **50–70 seconds** — Click Pay share. Show Rohan’s ₹45 on Wallet. Open Transaction History and expand the settlement to show −₹55 and +₹55 under one transfer ID. Switch to Atharva to show ₹305, up from ₹250.
4. **70–90 seconds** — Open server/money.js. Explain why the same key replays the result and why a second key for the same share hits the locked paid status. Show the unique share link as a second safeguard.

## Reading guide and settlement walkthrough

Start in [server/app.js](server/app.js) at POST /api/shares/:id/settle. POST /api/login authenticates an email and password. POST /api/demo selects a seeded demo user. The API uses the session actor for wallet access, group membership, share ownership and participant-only history. A direct transfer accepts integer `recipient` and `amount` in paise. Settlement uses only the share ID. Both require an Idempotency-Key header.

Follow [server/money.js](server/money.js) in this order.

1. **payment** starts a transaction and reserves the actor, operation and key using a unique-index upsert. A concurrent duplicate waits for the first transaction. The handler compares the stored SHA-256 digest with the digest of the validated fields in a fixed order. A mismatch returns 409. A matching committed request returns its stored JSON. If the first writer rolled back, the waiting writer can proceed.
2. **settle** locks one bill_shares row with FOR UPDATE, checks its owner, membership and due status, and reads the payer and amount from the stored bill and share.
3. **post** locks both wallets with separate primary-key reads in numeric ascending order, then checks funds. Direct transfers skip the share lock. Neither path takes a new share lock after locking wallets. This avoids reversing the wallet order on opposite-direction payments.
4. **post** inserts the transfer and both signed entries in the same transaction, then updates both cached balances. **settle** marks the share paid and **payment** saves the response.
5. [db/database.js](db/database.js) owns the connection for the entire callback. It commits once, rolls back on exceptions and releases in finally. The injected exception in [test/integration.js](test/integration.js) runs after the response write but before commit. No HTTP switch enables it.

## Schema and money rules

See [db/001.sql](db/001.sql) and [db/setup.js](db/setup.js).

| Tables | Purpose |
| --- | --- |
| users, wallets | Wallet IDs equal user IDs. Only system wallet 0 can be negative. Opening postings fund Atharva ₹250, Rohan ₹100, Meera ₹180 and Kabir ₹320 against −₹850. |
| memberships, bills, bill_shares | Active memberships control access. Each bill has a member payer and one share per member. Status is covered, due or paid. |
| friendships, bill_groups | One ordered pair per mutual connection. Each named group has one creator. |
| transfers, ledger | Each transfer records sender, recipient and positive amount. A nullable unique share_id links at most one settlement. The posting function writes two opposite entries. Triggers reject ledger updates and deletes. |
| accounts, sessions, auth_limits | Unique normalized email, salted password hash, revocable sessions and per-IP counters. |
| invitations | A single pending invitation per unordered pair. Acceptance creates a friendship and deletes the invitation in one transaction. |
| requests | Composite primary key on actor, operation and case-sensitive token. Digest and successful JSON response persist with the transfer. |

Money uses signed MySQL INT paise. Inputs must be safe positive integers up to 2,147,483,647. The UI parses decimal digits into paise. A bill needs at least one paisa per member. Divide with floor, then assign one extra paisa to each of the first remainder members ordered by user ID. For ₹10.03 the shares are 251, 251, 251 and 250 paise. Bill creation writes no postings.

## Verified locally and limits

On Windows with Node 24.22 and Compose MySQL 8.4, migration, repeat migration, demo seeding, the production build and all seventeen HTTP integration tests passed. The race helper waits for distinct MySQL connection IDs before releasing requests. Fifty identical requests produced one transfer and two entries. Twenty opposite-direction pairs completed with zero observed deadlock errors and unchanged final balances. This run does not guarantee deadlock freedom under every workload.

The suite also checked key conflicts, insufficient funds, concurrent settlement, rollback and retry, remainder allocation, authorization, and a mixed settlement and direct transfer. Additional tests cover mutual friends, group administration, selected participants, debt protection, and membership races with billing and settlement. After every test SQL checks both legs against each transfer and reconciles every wallet including wallet 0. The auth tests cover concurrent signup, session rotation, expiry, logout, throttling, demo separation and invitation transitions. Three Chrome scenarios verified registration, session persistence, friend approval, group creation, settlement, history, account switching, a ₹12.34 send and a ₹10.03 bill without a balance change.

This is a local simulation. Demo sign-in is unrestricted for the four seeded accounts. Cookies are shared across tabs and sessions survive server restarts. Use one tab or refresh after switching users. Database credentials are local constants, MySQL TLS uses an unverified local certificate and binary logging is off so schema users can install triggers. The two-entry invariant relies on the shared posting function, with tests detecting discrepancies. Privileged SQL writes outside the app could bypass it. There is no email verification, password recovery, automatic expired-row cleanup, automatic deadlock retry or history pagination. Registered email lookup can reveal whether an address is registered. Use test credentials and keep this project local. Other operating systems and browsers were not tested.