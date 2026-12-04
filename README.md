# Applyra — Portable Fullstack Rebuild

> **Status: scaffold only.** This repo contains the deployment scaffolding and
> a placeholder landing page. Feature work (auth, vault, workspace, payments,
> admin) is built on top of it by other workers. **No deployment has been
> performed and no public URL exists yet.**

Applyra is a white-label scholarship application platform by **Bilal Faisal**.
Students discover opportunities (Chevening, Erasmus Mundus, DAAD, Fulbright),
manage documents in a private vault, and complete applications in a 10-stage
workspace. The first application per verified identity is **free**; further
applications cost **$9.99 / Rs 2,800 PKR** via JazzCash (sandbox first).

Footer on every public page: *"Created & Developed by Bilal Faisal"* /
*"© 2026 Applyra. All Rights Reserved."* — no Muse branding anywhere.

## Stack

| Layer | Choice |
|---|---|
| Backend | Node.js 20 + TypeScript + Express |
| Frontend | React 19 + TypeScript + Tailwind CSS (Vite) |
| Data / Auth / Storage | Supabase Postgres + Auth + Storage (project `applyra`, ref `yruoqrkmnibaqmpfuyiw`, Singapore) |
| Payments | JazzCash hosted checkout — **sandbox first**, live disabled until merchant approval |
| Hosting | Railway Hobby $5/mo (primary). Render $7/mo fallback. Vercel Pro $20/mo only if the app were Next.js — this rebuild is Express, so Railway is primary. |
| Theme | `#09090F` background, `#8B5CF6` purple |

No Muse-only SDKs (`@hatch/space-sdk`, `ctx.db`, `ctx.blobs`) are used anywhere.

## Run locally

```bash
# 1. Install (npm workspaces: root + server + client)
npm install

# 2. Environment — copy the template and fill in values (names only in repo)
cp .env.example .env
# Required to boot: SUPABASE_URL, SUPABASE_ANON_KEY,
# SUPABASE_SERVICE_ROLE_KEY, SITE_URL=http://localhost:3000

# 3. Apply the Supabase migrations (authored separately, not yet applied)
#    In the Supabase dashboard SQL editor, or: supabase db push
#    Migrations live in supabase/migrations/ (see rebuild-spec.md §3).

# 4. Dev — server on :3000, client on :5173 (proxies /api to the server)
npm run dev

# 5. Production build + start (what Railway runs)
npm run build
npm start
```

Health check: `GET http://localhost:3000/health` → `{"status":"ok"}`

## Project structure

```
applyra-portable/
├── package.json            # npm workspaces (server + client), root scripts
├── server/
│   ├── package.json        # Express, @supabase/supabase-js, zod, helmet, cors
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts        # Express server: JSON, CORS, rate-limit, /health, static client in prod
│       ├── config/env.ts   # zod-validated env (fails fast on missing config)
│       └── routes/api.ts   # Placeholder mount — feature routers go here
├── client/
│   ├── package.json        # React 19, @tanstack/react-query, Tailwind, recharts
│   ├── vite.config.ts      # Dev proxy: /api -> localhost:3000
│   ├── tailwind.config.js  # Theme tokens: #09090F / #8B5CF6
│   └── src/
│       ├── main.tsx        # React Query provider + mount
│       ├── App.tsx         # Placeholder landing + required footer
│       └── index.css
├── supabase/migrations/    # (migrations to be placed here by the DB worker)
├── .env.example            # Env var NAMES only — no values
├── railway.json / Procfile / Dockerfile   # Railway deployment config
├── DEPLOY.md               # Step-by-step Railway deployment guide
└── README.md               # This file
```

## Key rules (from the rebuild spec)

- **Super Admin is Bilal Faisal only** — `zaynfaisalzf@gmail.com`, checked
  server-side on every admin page/route. No other email reaches the admin dashboard.
- **Duplicate identity = full account block.** Same passport/CNIC on a second
  account → 2nd account `blocked_duplicate`, no free credit, flagged for
  Super Admin review. Not just a rejected verification.
- **Per-student isolation.** Every query is scoped by the session student's
  id in server code, with RLS own-rows-only policies (via
  `students.auth_user_id`) as defence-in-depth; a student can never read
  another student's profile, documents, or progress.
- **Payments:** the browser redirect alone must NEVER unlock anything.
  Unlock only after server-side JazzCash verification.
- **No fake data.** All ten tables and the `student-documents` bucket start empty.
- **Secrets server-only.** `SUPABASE_SERVICE_ROLE_KEY` and all JazzCash secrets
  never appear in client code or client bundles.

## Still needed from Bilal

| Item | Why | Status |
|---|---|---|
| Supabase keys (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) | Server + client need them to boot | Not supplied — get from Supabase dashboard → Project Settings → API |
| JazzCash sandbox credentials (merchant ID, password, integrity salt, sandbox checkout/inquiry URLs) | Payments cannot be built or tested without them | Not supplied — from JazzCash merchant onboarding / sandbox docs |
| Railway account (Hobby $5/mo) | Deployment target | Needed before first deploy |
| Google consent screen publish / test users | Google sign-in only works for added test users while the consent screen is Testing (unpublished) | Add test users in Google Cloud, or publish/verify the screen |
| Confirmation of the deployed public URL | Supabase Site URL + redirect URLs and JazzCash return URL must match it | Set at deploy time (see DEPLOY.md) |

## Docs

- Full rebuild spec: `../rebuild-spec.md`
- Railway deployment: `DEPLOY.md`
