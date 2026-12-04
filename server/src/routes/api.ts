/**
 * API router — mounts the feature routers built by the backend worker.
 *
 *   /auth          register, verify-email, resend-verification, login,
 *                  logout, request-password-reset, reset-password, session
 *   /google        config, login, auth-report
 *   /vault         profile, documents (upload/list/delete/download)
 *   /applications  create/list, check-eligibility, authorize, advance,
 *                  stop-ai
 *   /payments      list, config, jazzcash/start, jazzcash/verify-return,
 *                  jazzcash/cancel
 *   /jazzcash      gateway-facing: callback, checkout-form, status/:txnRef
 *   /support       notifications, tickets, export
 *   /admin         overview, verify-payment, record-settlement,
 *                  refund-payment, resolve-case, supabase-report
 *
 * 36 ported actions + 1 new route (GET /vault/documents/:id/download)
 * = 37 routes. See ENDPOINTS.md for the full mapping.
 */
import { Router, type Request, type Response } from "express";
import { adminRouter } from "./admin";
import { applicationsRouter } from "./applications";
import { authRouter } from "./auth";
import { googleRouter } from "./google";
import { paymentsRouter } from "./payments";
import { supportRouter } from "./support";
import { vaultRouter } from "./vault";
import { jazzcashGatewayRouter } from "../payments/routes";

export const apiRouter = Router();

apiRouter.get("/", (_req: Request, res: Response) => {
  res.status(200).json({
    message: "Applyra API",
    status: "ok",
    actions: 36,
  });
});

apiRouter.use("/auth", authRouter);
apiRouter.use("/google", googleRouter);
apiRouter.use("/vault", vaultRouter);
apiRouter.use("/applications", applicationsRouter);
apiRouter.use("/payments", paymentsRouter);
apiRouter.use("/support", supportRouter);
apiRouter.use("/admin", adminRouter);
// Gateway-facing JazzCash surface (callback / checkout-form / status),
// owned by the payments worker. Built per request so it always uses
// the current store/config singletons (tests swap the store per test).
apiRouter.use("/jazzcash", (req, res, next) => jazzcashGatewayRouter()(req, res, next));
