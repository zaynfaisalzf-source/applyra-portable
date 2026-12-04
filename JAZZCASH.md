# JazzCash payments — Applyra

> **STATUS: IMPLEMENTED BUT UNVERIFIED AGAINST JAZZCASH.**
> No sandbox transaction has been run, because no JazzCash credentials
> exist yet. The signing, checkout, callback and inquiry code is written
> and unit/integration-tested with locally generated test data, but the
> field names, hash order and endpoint shapes have NOT been confirmed
> against JazzCash's gateway. Do not treat a sandbox payment as working
> until the first real sandbox transaction passes end-to-end (see
> "Testing a real payment" below).

## What this module does

- **First application FREE** per verified identity (handled by the
  applications flow: `usesFreeCredit`). Every further application
  costs **$9.99 / Rs 2,800 PKR**, charged through JazzCash.
- **Hosted checkout**: the student pays on JazzCash's page
  (Visa/Mastercard + JazzCash Wallet). Applyra never collects or stores
  card details.
- **Fail-closed verification**: a payment is marked `Verified` — and its
  application unlocked — ONLY after the gateway callback passes the
  signature/amount/currency/txn-ref checks AND a server-to-server
  inquiry confirms the transaction with JazzCash. A browser redirect
  alone never unlocks anything; a fake "success" callback, an amount
  mismatch, or an unanswered inquiry all leave the application locked.

## Routes (live in this repo)

Student-facing (owned by the routes worker, `server/src/routes/payments.ts`):

| Route | What it does |
|---|---|
| `GET /api/payments` | Student's own payments (+ free-credit flag). |
| `POST /api/payments/config` | Gateway mode, configured?, liveEnabled, fee. |
| `POST /api/payments/jazzcash/start` | **Initiate.** Body `{token, paymentId}`. Idempotent retry: reuses the same payment row and the same `txnRef`. Returns `{checkoutReady, txnRef, amountPkr, redirectUrl}`. `redirectUrl` is `null` (with `checkoutReady: false`) until the gateway is configured and the signing module can build the form. |
| `POST /api/payments/jazzcash/verify-return` | Student returns from JazzCash; the browser's claimed status is recorded and ignored. Verification is by server-side inquiry only. |
| `POST /api/payments/jazzcash/cancel` | Cancel an unverified payment. |

Gateway-facing (owned by the payments module, `server/src/payments/routes.ts`, mounted at `/api/jazzcash`):

| Route | What it does |
|---|---|
| `POST /api/jazzcash/callback` | **JazzCash return/notification target — set this as `JAZZCASH_RETURN_URL`.** Validates the `pp_` payload, verifies the response signature, then runs the server-to-server inquiry before unlocking. Returns 200 with `{status: Verified|Failed|…}`; unknown txn ref is 404; malformed payload is 400. |
| `GET /api/jazzcash/checkout-form?txnRef=…` | Serves the signed auto-submit form that POSTs the student to JazzCash. This is what `start` returns as `redirectUrl` — the hosted form needs a POST, so a plain redirect to the gateway URL cannot carry the payment. |
| `GET /api/jazzcash/status/:txnRef` | Authenticated (Bearer token) lookup of the student's own payment. Never returns secrets, hashes or passwords. Other students get 404. |

There is deliberately **no second initiate endpoint**: `POST
/api/payments/jazzcash/start` is the initiate step (paymentId-based,
per the scaffold's model). The gateway router only adds the pieces
that did not exist: the gateway callback, the checkout form, and the
txn-ref status lookup.

## Code map

| File | Contents |
|---|---|
| `server/src/payments/jazzcash.ts` | Config loader, txn-ref generator, HMAC-SHA256 signing, checkout field/form builder, callback verification, server-to-server inquiry, and the `inquireTransaction` / `buildCheckoutRedirect` / `jazzcashConfigured` seam the payment routes consume. |
| `server/src/payments/service.ts` | Gateway-callback orchestration against the `Store`: lookup by txn ref, event logging, verify → inquire → unlock. |
| `server/src/payments/routes.ts` | Gateway-facing Express router (`createJazzcashGatewayRouter` + prebuilt `jazzcashGatewayRouter()`). |
| `server/src/payments/index.ts` | Barrel export. |
| `server/tests/jazzcash.test.ts` | Pure-helper tests (config, signing, verification, inquiry). |
| `server/tests/gateway.test.ts` | HTTP tests for the gateway router + the start-flow handoff. |

Run the tests: `npm test --workspace=server` (74 tests at last run:
38 payments + 36 API; `tsc --noEmit` clean).

## Credentials Bilal must obtain from JazzCash

Ask JazzCash merchant onboarding / sandbox support for **both**
environments. Do not invent or guess these values.

**Sandbox (needed before any test payment):**

| Item | Env var | Notes |
|---|---|---|
| Sandbox Merchant ID | `JAZZCASH_MERCHANT_ID` | Issued by JazzCash for the sandbox account. |
| Sandbox Merchant Password | `JAZZCASH_PASSWORD` | Issued with the sandbox account. Server-only. |
| Sandbox Integrity Salt | `JAZZCASH_INTEGRITY_SALT` | Used to sign requests. Server-only, never sent to the browser. |
| Sandbox checkout (hosted-form) URL | `JAZZCASH_CHECKOUT_URL` | The URL the signed form POSTs to. |
| Sandbox inquiry API URL | `JAZZCASH_INQUIRY_URL` | The server-to-server verification endpoint. |
| Return URL | `JAZZCASH_RETURN_URL` | Must be exactly `https://<deployed-app>/api/jazzcash/callback`. Register this URL with JazzCash. |

**Production (only after merchant approval):** the same five items
again, for the live account: live Merchant ID, live Password, live
Integrity Salt, live checkout URL, live inquiry URL. Live credentials
are different values from sandbox — never copy sandbox values into
the live settings.

Also request the **official merchant integration docs** (hosted-checkout
field list, secure-hash construction, response fields, inquiry API)
and confirm the items marked UNVERIFIED in `jazzcash.ts` against them:
`pp_` field names, `SECURE_HASH_FIELD_ORDER`,
`RESPONSE_HASH_FIELD_ORDER`, `INQUIRY_HASH_FIELD_ORDER`, the
`MWALLET` txn type, `pp_Version "1.1"`, response code `000`, and the
"amount is in paisa" rule. If any differ, change only those constants;
every caller uses them.

## Environment variables

All names are already in `.env.example`. Set them in the Railway
dashboard for production; locally, in `.env` (never committed).

```text
JAZZCASH_MODE=sandbox            # sandbox (default) or live
JAZZCASH_MERCHANT_ID=
JAZZCASH_PASSWORD=               # server-only
JAZZCASH_INTEGRITY_SALT=         # server-only
JAZZCASH_CHECKOUT_URL=
JAZZCASH_INQUIRY_URL=
JAZZCASH_RETURN_URL=             # https://<app>/api/jazzcash/callback
JAZZCASH_FEE_PKR=2800            # per paid application; default 2800
```

Behaviour: mode defaults to `sandbox`. `JAZZCASH_MODE=live` with
incomplete production credentials **throws at config load** — live is
never silently half-enabled. `liveEnabled` is true only when mode is
`live` AND all production credentials are present.

## Activating live (after merchant approval)

1. Get the live credentials + live URLs from JazzCash (table above).
2. In the Railway dashboard, set the live values for
   `JAZZCASH_MERCHANT_ID`, `JAZZCASH_PASSWORD`,
   `JAZZCASH_INTEGRITY_SALT`, `JAZZCASH_CHECKOUT_URL`,
   `JAZZCASH_INQUIRY_URL` (keep `JAZZCASH_RETURN_URL` pointing at the
   deployed `/api/jazzcash/callback`).
3. Run **one full sandbox payment first** (below) and confirm the
   payment lands `Verified` and the application unlocks.
4. Only then set `JAZZCASH_MODE=live` and redeploy.
5. Run one small live payment (Bilal's own card/wallet) and confirm
   the same flow before announcing payments to students.

## Settlement — which account receives the money

Settlement goes to the **bank account named in Bilal's JazzCash
merchant agreement** — not to a wallet, not to Applyra, and not to
any account assumed by this code. JazzCash settles card/wallet
payments to the merchant's registered bank account per the agreement
(less the gateway fee, on JazzCash's settlement schedule). This
codebase records `gatewayFeePkr` / `netSettlementPkr` /
`settlementStatus` on the payment row for the admin flow to fill in
once JazzCash reports the settlement; it does not move money and
does not assume any settlement account. Bilal must confirm the
settlement account and fee schedule in the merchant agreement before
going live.

## Testing a real payment (after approval)

1. Set the sandbox env vars (above) and redeploy/restart the server.
2. `POST /api/payments/config` with a student token should report
   `{"mode":"sandbox","configured":true,"liveEnabled":false,"feePkr":2800}`.
3. As a test student with a paid (non-free) application in "Payment
   required", call `POST /api/payments/jazzcash/start`. Expect
   `checkoutReady: true` and a `redirectUrl` to
   `/api/jazzcash/checkout-form?txnRef=APPLYRA-…`.
4. Open the `redirectUrl`: it auto-submits the signed form to the
   JazzCash sandbox page. Pay with a JazzCash sandbox test card/wallet
   (test credentials come from JazzCash sandbox support).
5. After paying, JazzCash returns to `/api/jazzcash/callback`. Expect:
   the payment row becomes `Verified`, a `payment_events` chain of
   `initiated → callback_received → verified`, and the application
   moves "Payment required" → "Eligibility review".
6. Negative checks (all must keep the application locked):
   - cancel/abandon the payment on the JazzCash page → payment
     `Failed`, application stays "Payment required";
   - hit the return URL directly in the browser without paying →
     nothing unlocks (no `Verified` row, no `verified` event);
   - pay the wrong amount in the sandbox → `Failed`
     (`amount_mismatch`).
7. If every sandbox callback fails with `signature_unverifiable`,
   the response-hash field list (`RESPONSE_HASH_FIELD_ORDER` in
   `jazzcash.ts`) does not match JazzCash's real response — correct
   it against the official docs; do not bypass the check.

## Design notes / known limitations

- **Duplicate-payment guard**: one active payment row per application.
  `start` reuses the existing row and txn ref while it is payable
  (idempotent retry). A `Verified` payment cannot be paid again
  (409). There is a read-then-write race if two starts land at the
  same instant; migration 0005 should add a partial unique index on
  `payments(application_id) WHERE status IN ('Payment required',
  'Pending')` to close it.
- **Txn refs**: `APPLYRA-<first 8 hex of the application id>-<16
  random hex>`, e.g. `APPLYRA-123e4567-abcdef0123456789`. Unique per
  payment attempt; the DB unique constraint on `txn_ref` is the
  backstop.
- **Free credit**: the first application of a verified identity is
  free (`usesFreeCredit` on the application). A duplicate/blocked
  identity gets no free credit (enforced by the auth/applications
  flow, not by this module).
- **`pp_Password` in the checkout form**: JazzCash's hosted-form
  protocol requires the merchant password as a hidden form field
  POSTed to the JazzCash checkout URL over HTTPS. It is sent only to
  that URL, never logged, never stored in the browser, and never
  returned by any endpoint. If JazzCash offers a server-side
  session/token API for this merchant account, migrate to it and drop
  the password from the form.
- **Status values**: this module uses the Store's values
  (`"Pending"` / `"Verified"` / `"Failed"` …). The rebuild spec §3
  spells them lowercase (`pending` / `verified` / `failed`) and
  migration 0002's check constraint uses lowercase. The
  store/migration owner must map the two when migration 0005 (the
  task-model tables the `SupabaseStore` expects) is authored; until
  then the module runs against the `MemoryStore` in tests and the
  `SupabaseStore` only once 0005 exists. Event types written by this
  module are exactly `initiated` / `callback_received` / `verified` /
  `failed` (the migration 0002 set).
- **Inquiry is authoritative**: the callback's `pp_SecureHash` is
  verified first, but the unlock decision rests on the server-to-server
  inquiry. If the inquiry URL is not configured, a genuine-looking
  callback leaves the payment `Pending` with gateway status
  `INQUIRY_NOT_CONFIGURED` for manual review — it is never unlocked.
- **No secrets in this repo**: only env var *names* appear in
  `.env.example` and this doc. Never paste merchant IDs, passwords or
  salts into code, chat, or docs.
