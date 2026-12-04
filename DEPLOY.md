# Applyra — Railway Deployment Guide

> **No deployment has been performed yet. No public URL exists.**
> This guide describes the steps to perform the first deployment.
> Nothing here has been run against Railway or Supabase by the scaffold worker.

## 0. Prerequisites

- A Railway account (Hobby plan, $5/mo) — needed from Bilal.
- The repo pushed to GitHub (root of the repo = `applyra-portable/`,
  or set the Railway root directory to it).
- Supabase keys from the Supabase dashboard → Project Settings → API:
  `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- The four database migrations applied to the Supabase project
  (`supabase/migrations/` 0001–0004, fixed 4 Dec 2026 — one canonical
  10-table schema), RLS enabled, and the private `student-documents`
  storage bucket created (see `supabase/README.md`).

## 1. Create the Railway project

1. In the Railway dashboard, click **New Project → Deploy from GitHub repo**.
2. Select the Applyra repo. If the repo root is not `applyra-portable/`,
   set **Settings → Root Directory** to the folder containing `railway.json`.
3. Railway detects the Node app via `railway.json` / `Dockerfile` and starts
   a first build. It will fail at boot until env vars are set — that is expected.

## 2. Set environment variables (Railway dashboard)

In the service's **Variables** tab, add every variable from `.env.example`
(names only — values come from the dashboards, never from the repo):

| Variable | Value source |
|---|---|
| `SUPABASE_URL` | Supabase dashboard → Project Settings → API → Project URL (`https://yruoqrkmnibaqmpfuyiw.supabase.co`) |
| `SUPABASE_ANON_KEY` | Same page → anon/public key |
| `SUPABASE_SERVICE_ROLE_KEY` | Same page → service_role key (**server-only**, never in client code) |
| `SITE_URL` | The Railway public URL from step 3 (set this **after** the domain exists, then redeploy) |
| `GOOGLE_CLIENT_ID` | Google Cloud project `applyra-516715` — client ID only; the secret stays in Supabase |
| `JAZZCASH_MODE` | `sandbox` (live stays off until merchant approval) |
| `JAZZCASH_MERCHANT_ID` / `JAZZCASH_PASSWORD` / `JAZZCASH_INTEGRITY_SALT` | JazzCash sandbox credentials (from Bilal) |
| `JAZZCASH_CHECKOUT_URL` / `JAZZCASH_INQUIRY_URL` | JazzCash sandbox endpoints |
| `JAZZCASH_RETURN_URL` | `<SITE_URL>/api/jazzcash/callback` (must match the deployed callback route) |
| `JAZZCASH_FEE_PKR` | `2800` |
| `SUPER_ADMIN_EMAIL` | `zaynfaisalzf@gmail.com` |
| `PORT` | Leave unset — Railway injects its own `PORT` |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Only if a direct Postgres connection is needed; normally not required |

Railway redeploys automatically after variable changes.

## 3. Get the public URL

1. In the service's **Settings → Networking**, click **Generate Domain**.
   Railway assigns a public URL like `https://applyra-production.up.railway.app`.
2. Copy it, set it as `SITE_URL` in Variables (step 2), and redeploy.

## 4. Point Supabase at the Railway URL

In the Supabase dashboard → **Authentication → URL Configuration**:

- **Site URL:** the Railway public URL (e.g. `https://applyra-production.up.railway.app`).

Do NOT add an `/auth/callback` redirect URL: there is no such route in
the server or client. Auth in this app is custom session-token auth in
`students` plus Google ID-token verification server-side
(`POST /api/auth/google/login`) — there is no Supabase Auth client and no
Auth callback to allow-list. The Supabase → Google redirect
(`https://yruoqrkmnibaqmpfuyiw.supabase.co/auth/v1/callback`) does **not**
change; it is already configured in Google Cloud, and it is the Supabase
callback, not the app's URL.

## 5. Add the Railway origin to Google OAuth

In Google Cloud Console → project `applyra-516715` → **APIs & Services →
Credentials → "Applyra Web" (OAuth client)**:

- **Authorized JavaScript origins:** add the Railway public URL.
- **Authorized redirect URIs:** leave the Supabase callback as-is
  (`https://yruoqrkmnibaqmpfuyiw.supabase.co/auth/v1/callback`).

Note: the consent screen is **Testing (unpublished)** — Google sign-in works
only for added test users until the screen is published/verified. Add test
users in Google Cloud, or publish the screen (see README "Still needed").

## 6. Verify the deployment

```bash
# Health check — must return {"status":"ok"}
curl https://<railway-domain>/health

# API root — placeholder until feature routes land
curl https://<railway-domain>/api
```

Also open the Railway public URL in a browser: the placeholder landing page
should render with the footer *"Created & Developed by Bilal Faisal"* /
*"© 2026 Applyra. All Rights Reserved."*

## 7. Where to look when something fails

- **Build logs:** Railway dashboard → service → **Deployments** → select the
  deployment → **Build Logs**.
- **Runtime logs:** same deployment → **Logs** (or the service's **Logs** tab).
  The server logs `Applyra server listening on port <PORT> (production)` on boot.
  A missing-env boot failure prints `Invalid environment configuration` with
  the missing field names — add them in Variables and redeploy.
- **Health check:** Railway marks the deployment unhealthy if `/health`
  does not return 200 within 120s (see `railway.json` `healthcheckPath`).

## 8. Fallback hosting

If Railway is unavailable: Render ($7/mo) — same repo, same build/start
commands (`npm install && npm run build` / `npm start`), same env vars, and
the same `/health` check. Vercel Pro ($20/mo) is **not** the fallback for
this rebuild — it is only relevant if the app were Next.js; this rebuild is
Express, so Railway is primary and Render is the fallback.

## 9. What this guide does NOT cover

- Applying Supabase migrations (DB worker / Supabase SQL editor).
- JazzCash live mode — deliberately out of scope until merchant approval.
- Google consent-screen verification/publishing — Bilal's decision.
