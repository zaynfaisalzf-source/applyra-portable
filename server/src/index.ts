/**
 * Applyra API server — Express + TypeScript.
 *
 * Serves the API under /api and the built React client in production.
 * No business logic lives here: feature routes are owned by other workers
 * and mounted in src/routes/api.ts. No Muse-only SDKs are used anywhere.
 */
import cors from "cors";
import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import path from "node:path";
import { loadEnv } from "./config/env";
import { errorHandler } from "./errors";
import { apiRouter } from "./routes/api";

const env = loadEnv();
const app = express();

// Security headers. CSP is relaxed for the built SPA; tighten per-route
// when auth/payment pages are added.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }),
);

// JSON body parsing (10 MB cap — base64 document uploads of up to
// ~5.5 MB decode to ~7.4 MB of base64; the old 1 MB cap rejected them).
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: false, limit: "10mb" }));

// CORS: same-origin in production; local Vite dev server in development.
const allowedOrigins = [env.SITE_URL, "http://localhost:5173", "http://127.0.0.1:5173"];
app.use(
  cors({
    credentials: true,
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error(`Origin not allowed: ${origin}`));
    },
  }),
);

// Railway terminates TLS at its edge proxy and forwards the real client
// IP in X-Forwarded-For — Express must trust one proxy hop, otherwise
// express-rate-limit sees every user as the same proxy IP (and logs
// ERR_ERL_UNEXPECTED_X_FORWARDED_FOR).
app.set("trust proxy", 1);

// Basic abuse protection on all /api routes.
app.use(
  "/api",
  rateLimit({
    legacyHeaders: false,
    max: 300,
    standardHeaders: "draft-7",
    windowMs: 15 * 60 * 1000,
  }),
);

// Health check — used by Railway and by deploy verification.
app.get("/health", (_req: Request, res: Response) => {
  res.status(200).json({ status: "ok" });
});

// API routes (placeholder mount — feature routers are added by other workers).
app.use("/api", apiRouter);

// 404 for unknown API paths — registered BEFORE the SPA catch-all so
// unknown /api routes never fall through to index.html in production.
app.use("/api", (_req: Request, res: Response) => {
  res.status(404).json({ error: "not_found" });
});

// Serve the built React client in production (client/dist).
if (env.NODE_ENV === "production") {
  const clientDist = path.resolve(__dirname, "../../client/dist");
  app.use(express.static(clientDist));
  app.get("*", (_req: Request, res: Response) => {
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

// Central error handler — ApiErrors carry their own status/code;
// never leak stack traces in production.
app.use(errorHandler);

const server = app.listen(env.PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Applyra server listening on port ${env.PORT} (${env.NODE_ENV})`);
});

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});

export { app };
