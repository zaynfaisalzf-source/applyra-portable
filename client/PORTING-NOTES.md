# Applyra — Frontend Porting Notes (applyra-2 → portable React client)

Source inspected: `~/workspace/ts-spaces/applyra-2/client/src/App.tsx`
(1,278 lines, single-file React 19 SPA) + `client/src/api.ts` (typed RPC proxy)
+ `server/src/actions.ts` (36 actions, the authoritative contract) +
`client/src/theme.css`. Target: `~/workspace/applyra/portable/client/`
(React 19 + TypeScript + Tailwind v3 + Vite + React Query).

## What was preserved

- **All views, copy, theme and UX, 1:1 where possible:** landing (hero,
  How It Works 5-step card, Opportunities, Pricing, Questions), login /
  register / forgot-password, dashboard shell (collapsible sidebar, mobile
  drawer + bottom nav, header with free-credit chip + notification bell),
  Overview (welcome banner, 4 stat cards, document-verification ring,
  get-started checklist), Profile form (all 18 fields in the same 3
  sections), Document Vault (6 categories, upload pipeline Uploading →
  Scanning → AI Reading → Verification → Verified, category coverage grid,
  upload history), Find Scholarships (the same 4 opportunities with the
  same blurbs, funding text, required docs and official links),
  Eligibility Checker panel (verdict + per-check explanations), Cost
  Calculator, Applications (authorize modal, per-application authorization),
  10-stage workspace with STOP AI NOW, Payments (JazzCash card, exact
  Rs 2,800 display default, history, receipt, retry/cancel, verify),
  Application History, Notifications, Support tickets + FAQ, Security &
  Privacy (data export, sign-out), Super Admin dashboard (overview stats,
  duplicate cases, students, payments/settlements/refunds, Google +
  Supabase reports), AI assistant floating chat (same rule-based replies,
  same animated states), footer with the expandable legal links and the
  required lines "Created & Developed by Bilal Faisal" / "© 2026 Applyra.
  All Rights Reserved." No Muse branding anywhere.
- **Static data verbatim:** the 4-opportunity catalog (Chevening, Erasmus
  Mundus, DAAD, Fulbright incl. Fulbright's `url: null` — it directs to
  usefp.org by name; no URL invented), the 6 `DOC_CATEGORIES` groups, the
  10 `STAGES` list, pricing (first FREE per verified identity, then
  $9.99 / Rs 2,800 PKR), the duplicate-identity rule copy, and all legal
  texts.
- **Behaviour:** register returns a session token immediately and the
  dashboard works with email verification "pending" (banner shown), exactly
  as applyra-2 behaved; the dashboard always shows the logged-in student's
  own name from `GET /api/session`; empty states everywhere when the API
  returns empty — no seeded demo students/payments/documents.
- **Google sign-in honesty:** the official Google Identity Services button
  renders only when `GET /api/auth/google-config` reports
  `{ configured: true, clientId }`; otherwise the button shows the same
  "not active yet" explanation as applyra-2. The client never claims
  Google login works.
- **Recharts:** applyra-2's `App.tsx`/`main.tsx` import no Recharts (grep
  confirms zero references) — the scaffold's `recharts` dependency is
  therefore unused here too, matching the original. React Query is used
  throughout, as in the original.

## What changed (RPC → REST)

- **Transport:** `api.ts`'s `createActionClient` RPC proxy (`POST
  {action, args}` to `./actions`, `@hatch/space-sdk`) is replaced by
  `src/lib/api.ts`: plain `fetch` against the Express API. Base URL comes
  from **one documented env name, `VITE_API_URL`** (default `""` =
  same-origin `/api`; Vite dev proxy forwards to `:3000`; production
  Express serves the client). See `client/.env.example`.
- **Auth:** the session token is no longer passed as an argument to every
  action. It is stored in `localStorage` under the same key as before
  (`applyra_token`) and sent as `Authorization: Bearer <token>` on every
  authenticated call. A failed session (401/expired) clears the token and
  returns the user to the sign-in screen.
- **Errors:** the server answers failures as JSON `{ "error": "<message>" }`
  (or `{ "message": ... }`); the client surfaces that message as an `Error`.
- **Uploads:** `uploadDocument` no longer sends base64 JSON (max ~5 MB in
  the old RPC body). It sends `multipart/form-data` (`file`, `category`,
  `docType`) — the server stores bytes in Supabase Storage
  (`student-documents` bucket) and fingerprints them server-side, per the
  server's own 1 MB JSON-body comment. Same 5 MB client-side guidance.
- **New: Download button** in the vault. `GET /api/documents/:id/download`
  must return JSON `{ "url": "<signed url>" }` (the client also accepts
  `downloadUrl`); the client opens the signed URL in a new tab.
- **New: verify-email card.** applyra-2 exposed `verifyEmail` /
  `resendVerification` actions but never rendered a UI for them. This port
  adds one: a "Verify email" page reachable from the login screen, plus an
  inline verify panel in the Overview pending banner (6-digit code +
  resend). The forgot-password copy was updated to match: codes are
  delivered by email only, never shown on screen.
- **Files split** (the scaffold worker owns `package.json` / `vite.config.ts`
  / `tailwind.config.js` — untouched): `src/lib/api.ts` (REST client +
  types), `src/lib/data.ts` (static catalogs), `src/lib/ui.tsx` (shared
  classes, Logo, Footer, StatCard), `src/components/AuthScreen.tsx`
  (landing + auth), `src/components/Dashboard.tsx` (all dashboard
  sections + shell), `src/App.tsx` (token/session gate),
  `src/index.css` (theme.css animations ported to Tailwind v3; the
  `tailwindcss-safe-area` plugin is not installed, so `.pt-safe` /
  `.pb-safe` are plain `env()` utilities; `h-4.5 min-w-4.5` became
  `h-5 min-w-5`, which Tailwind v3 supports).
- **Removed:** `@hatch/space-sdk` entirely (`createActionClient`,
  `actionFields` macro, `fileToBase64`, `SafeAreaTopScrim`). No
  service-role keys or payment secrets in frontend code (unchanged rule).

## RPC → REST endpoint map (all 36 actions)

Response shapes are unchanged from `actions.ts` zod outputs.

| # | applyra-2 action | REST endpoint | Notes |
|---|---|---|---|
| 1 | `register` | `POST /api/auth/register` | `{fullName, email, password}` → `{token, student}` |
| 2 | `verifyEmail` | `POST /api/auth/verify-email` | `{email, code}` → `{token, student}` |
| 3 | `resendVerification` | `POST /api/auth/resend-verification` | `{email}` → `{ok:true}` |
| 4 | `login` | `POST /api/auth/login` | `{email, password}` → `{token, student}` |
| 5 | `getGoogleConfig` | `GET /api/auth/google-config` | → `{configured, clientId}`; public, no token |
| 6 | `googleLogin` | `POST /api/auth/google` | `{idToken}` → `{token, student, created}` |
| 7 | `googleAuthReport` | `GET /api/admin/reports/google` | admin only |
| 8 | `supabaseReport` | `GET /api/admin/reports/supabase` | admin only |
| 9 | `requestPasswordReset` | `POST /api/auth/request-password-reset` | `{email}` → `{ok:true}` |
| 10 | `resetPassword` | `POST /api/auth/reset-password` | `{email, code, newPassword}` → `{ok:true}` |
| 11 | `logout` | `POST /api/auth/logout` | → `{ok:true}` |
| 12 | `getSession` | `GET /api/session` | → `{student, profile, counts}` |
| 13 | `saveProfile` | `PUT /api/profile` | `{profile}` → `{ok, blocked, message}` |
| 14 | `uploadDocument` | `POST /api/documents` | multipart `file, category, docType` → `{ok, blocked, message, documentId}` |
| 15 | `listDocuments` | `GET /api/documents` | → `{documents}` |
| 16 | `deleteDocument` | `DELETE /api/documents/:id` | → `{ok:true}` |
| 17 | `checkEligibility` | `POST /api/eligibility` | `{opportunityName, minCgpa, degreeLevels, requiredDocTypes, languageRequired}` → `{verdict, checks}` |
| 18 | `createApplication` | `POST /api/applications` | `{opportunityId, opportunityName, country}` → `{applicationId, usesFreeCredit, status}` |
| 19 | `listApplications` | `GET /api/applications` | → `{applications}` |
| 20 | `authorizeApplication` | `POST /api/applications/:id/authorize` | → `{ok:true}` |
| 21 | `advanceWorkspace` | `POST /api/applications/:id/advance` | → `{stage, status}` |
| 22 | `stopAi` | `POST /api/applications/:id/stop-ai` | → `{ok:true}` |
| 23 | `listPayments` | `GET /api/payments` | → `{freeCreditAvailable, payments}` |
| 24 | `getPaymentConfig` | `GET /api/payments/config` | → `{mode, configured, liveEnabled, feePkr, feeUsd}` |
| 25 | `startJazzCashCheckout` | `POST /api/payments/:id/checkout` | → `{ok, checkoutReady, txnRef, amountPkr, message, redirectUrl}` |
| 26 | `verifyJazzCashReturn` | `POST /api/payments/:id/verify` | `{claimedStatus}` → `{ok, verified, status, message}` |
| 27 | `cancelJazzCashPayment` | `POST /api/payments/:id/cancel` | → `{ok:true}` |
| 28 | `listNotifications` | `GET /api/notifications` | → `{notifications}` |
| 29 | `createTicket` | `POST /api/support/tickets` | `{subject, message}` → `{ok:true}` |
| 30 | `listTickets` | `GET /api/support/tickets` | → `{tickets}` |
| 31 | `exportData` | `GET /api/me/export` | → `{json}` (stringified export) |
| 32 | `adminOverview` | `GET /api/admin/overview` | admin only |
| 33 | `adminVerifyPayment` | `POST /api/admin/payments/:id/verify` | admin only → `{ok:true}` |
| 34 | `adminRecordSettlement` | `POST /api/admin/payments/:id/settle` | admin only; `{gatewayFeePkr, netSettlementPkr, settlementStatus}` |
| 35 | `adminRefundPayment` | `POST /api/admin/payments/:id/refund` | admin only → `{ok:true}` |
| 36 | `adminResolveCase` | `POST /api/admin/cases/:id/resolve` | admin only; `{unblock}` → `{ok:true}` |
| — | *(new)* | `GET /api/documents/:id/download` | → `{url}` signed download URL (no applyra-2 equivalent) |

**Backend contract the client expects** (for the backend worker): all
endpoints live under `/api`; authenticated calls require
`Authorization: Bearer <token>`; errors are JSON `{ "error": "<message>" }`
with a non-2xx status; `GET /api/auth/google-config` and the `POST
/api/auth/*` public endpoints take no token. The server is still the
scaffold placeholder (`server/src/routes/api.ts` mounts no feature
routers yet) — **no endpoint above is live yet**, so the UI cannot be
exercised end-to-end until the backend worker implements them.

## Known gaps / honest limitations

1. **Workspace stage cap 7 vs 10-stage display (carried over, not fixed).**
   applyra-2's `advanceWorkspace` caps at `Math.min(stage + 1, 7)`, so the
   AI can never reach stages 8–10. The UI renders this honestly: stages
   8–10 are labelled "(you, on the portal)", the workspace shows "Waiting
   for you — your turn" at stage 7, and "Submitted" is never faked. If the
   backend later advances past 7, the UI already handles it (the `waiting`
   check is `stage >= 7`).
2. **Email verification / password-reset delivery depends on the server's
   email setup (Supabase SMTP).** The client only collects the code and
   posts it; if SMTP is not configured, codes cannot arrive. The UI says
   this plainly instead of pretending delivery works.
3. **Google login depends on the backend** (`GOOGLE_CLIENT_ID` configured
   + this site's origin in Authorized JavaScript origins + consent screen
   published or test users added). Until then the button shows "not active
   yet", exactly as in applyra-2.
4. **JazzCash is not configured** (no sandbox merchant credentials supplied
   yet). The Payments page shows the same "not active yet" state as
   applyra-2 and the exact PKR fee comes from `GET /api/payments/config`
   when it exists; the "Rs 2,800" shown before config loads is the display
   default from the original UI, not a live figure.
5. **No live backend to test against.** The client builds and renders
   (see Build below), but every data call will 404 until the backend
   worker implements the routes in the table above. The landing page
   renders fully without a backend; the dashboard needs a session.
6. **Upload size:** the old RPC capped base64 at ~5 MB; the new multipart
   upload relies on the server's body/storage limits — the client still
   advertises "max ~5 MB" as in the original.

## Build

`npm install` + `npm run build` (tsc + vite) in `client/` — see report for
the result. `npm run dev` serves the client on `:5173` with `/api`
proxied to the Express server on `:3000`.
