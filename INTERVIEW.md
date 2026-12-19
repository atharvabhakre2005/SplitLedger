# Explaining SplitLedger in an interview

## A 30-second introduction

“I built a React, Express and MySQL app for splitting bills and moving simulated INR between wallets. The hardest part was keeping money correct when two requests arrive together. I use integer paise, balanced ledger entries, ordered row locks and idempotency keys. My tests send concurrent HTTP requests to a real MySQL database and check the persisted balances, transfers and ledger entries.”

## Trace one payment from the click to commit

| Open this file | What to point out |
| --- | --- |
| [src.jsx](src.jsx) | The UI parses rupees into integer paise. The send form keeps its key for an unchanged submission. Each bill share has a stable settlement key. |
| [server/auth.js](server/auth.js) | The session cookie identifies a database session. Its user ID becomes req.actor. The optional current-user header only detects a stale tab. |
| [server/app.js](server/app.js) | The handler constructs a small, validated input. For settlement the client supplies the share ID. The database supplies its amount and recipient. |
| [server/money.js](server/money.js) | Read payment, settle and post in that order. A unique request row serializes retries. A share row lock protects settlement. Both wallet locks precede the funds check. |
| [db/database.js](db/database.js) | One pooled connection runs the transaction. An exception triggers rollback. The finally block returns the connection. |
| [test/integration.js](test/integration.js) | The race helper waits for distinct connection IDs. The afterEach queries verify the two entries and wallet reconciliation after every test. |

## A whiteboard example

Atharva paid ₹220 outside the app. Recording a bill writes four shares of 5,500 paise. His is covered. Three are due. No money moves at creation.

When Rohan settles, one transfer links to his share. The database commits both entries, both wallet updates, the paid status and the saved response together.

| Wallet | Before | Entry | After |
| --- | ---: | ---: | ---: |
| Rohan | ₹100 | −₹55 | ₹45 |
| Atharva | ₹250 | +₹55 | ₹305 |
| Combined | ₹350 | ₹0 | ₹350 |

Run `npm run race` in another terminal. Explain the separate ₹100 test fixture before displaying its ₹20 final balance. The live wallet and test database are independent. For the full 90-second script see [README](README.md).

## Questions to rehearse

**Why keep a balance and a ledger?** The balance gives a quick read and a row to lock. The ledger explains every change. Each update must keep the balance equal to the sum of that wallet’s entries. The seed and registration code fund wallets through the same posting function, so reconciliation includes opening money.

**What if the server commits but the response disappears?** Retry with the original key and payload. The saved response returns the original transfer ID. A changed amount returns 409. A new key represents another send. The UI currently keeps a direct-send key in memory, so a full reload loses it.

**What if two keys pay one share?** The second request waits on the share lock and sees the paid state. A unique transfer link provides a second safeguard. For two unrelated sends from one wallet, the wallet lock and funds check protect against overspending.

**How do you reduce deadlocks?** Acquire the request record, then the share for settlement, then the smaller and larger wallet IDs. Direct sends skip the share. The opposite-direction test exercised 20 pairs. This is evidence for that workload. A production service would also handle transient database deadlocks with bounded retries.

**How do you protect signup and sign-in?** The normalized email has a unique index. Signup hashes the password before taking transaction locks. The account, profile, wallet, balanced opening transfer and session are created together. The server looks up a session using the digest of an opaque cookie. Logout deletes the row, and the expiry check runs on every protected request. The tradeoff is a database lookup for immediate revocation.

**How is authorization different from authentication?** A valid session tells me who called. The endpoint still checks whether they own the share, belong to the group or participated in the transfer. Only an invitation recipient can accept. The group creator controls membership.

**Can removing a member break an unpaid bill?** Bill creation and membership updates both lock the group before reading members. If a new bill commits first, outstanding debts block removal. If removal commits first, the removed person cannot be included. Inactive memberships retain historical links.

**What would you improve before public use?** Remove public demo access from the public deployment, verify emails, implement account recovery, manage secrets and TLS, automate cleanup, and add monitoring. The current service uses simulated funds and a single local database. Its race tests do not measure production throughput.