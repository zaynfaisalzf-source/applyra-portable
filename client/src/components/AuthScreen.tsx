/**
 * Public screens ported from applyra-2's AuthScreen: landing page
 * (hero, How It Works, Opportunities, Pricing, Questions) plus the
 * login / register / forgot-password / verify-email cards.
 *
 * Google sign-in: Google Identity Services renders the official button
 * ONLY when GET /api/auth/google-config reports { configured: true,
 * clientId }. Until then the button honestly says Google sign-in is not
 * active yet — the client never claims a working Google login.
 *
 * Email verification: applyra-2's register returns a session token
 * immediately (the account works with verification "pending"), and the
 * dashboard shows a pending banner. That behaviour is preserved. This
 * port adds the verify-email card the original lacked: the banner (and
 * the login screen) link to it, where the student enters the 6-digit
 * code sent to their email, or requests a resend. Delivery depends on
 * the server's email setup (Supabase SMTP) — see PORTING-NOTES.md.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { OPPORTUNITIES } from "../lib/data";
import { btnGhost, btnPrimary, Footer, inputCls, Logo } from "../lib/ui";

type AuthPage = "home" | "login" | "register" | "forgot" | "verify";

/* ------------------------- Google sign-in (real) ------------------------- */
/* Uses Google Identity Services: Google's own script renders the official
   button and returns an ID token, which Applyra's server verifies against
   Google before any session is issued. The button only renders when the
   server reports a configured OAuth client ID (GOOGLE_CLIENT_ID). */
type GoogleIdApi = {
  initialize: (cfg: {
    client_id: string;
    callback: (r: { credential?: string }) => void;
    auto_select?: boolean;
  }) => void;
  renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
};
let gsiPromise: Promise<GoogleIdApi | null> | null = null;
function loadGoogleId(): Promise<GoogleIdApi | null> {
  if (!gsiPromise) {
    gsiPromise = new Promise((resolve) => {
      const read = () =>
        (window as unknown as { google?: { accounts?: { id?: GoogleIdApi } } })
          .google?.accounts?.id ?? null;
      if (read()) {
        resolve(read());
        return;
      }
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = () => resolve(read());
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }
  return gsiPromise;
}

function GoogleSignInButton({
  clientId,
  onCredential,
  onError,
}: {
  clientId: string;
  onCredential: (idToken: string) => void;
  onError: (msg: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    loadGoogleId().then((id) => {
      if (cancelled) return;
      if (!id || !hostRef.current) {
        onError(
          "Google sign-in could not load. Check your connection and try again, or use email + password.",
        );
        return;
      }
      id.initialize({
        client_id: clientId,
        callback: (r) => {
          if (r.credential) onCredential(r.credential);
          else onError("Google did not return a sign-in credential. Please try again.");
        },
      });
      hostRef.current.innerHTML = "";
      id.renderButton(hostRef.current, {
        theme: "outline",
        size: "large",
        text: "continue_with",
        shape: "rectangular",
        logo_alignment: "left",
        width: 320,
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);
  return (
    <div
      ref={hostRef}
      className="flex min-h-[44px] items-center justify-center"
      aria-label="Continue with Google"
    />
  );
}

export function AuthScreen({
  onAuth,
  initialPage = "home",
  initialEmail = "",
  onSkipVerify,
}: {
  onAuth: (token: string) => void;
  /** Page to open on (used by the App's verify-first gate for unverified sessions). */
  initialPage?: AuthPage;
  /** Email to prefill (used by the App's verify-first gate). */
  initialEmail?: string;
  /** When set, the verify card offers "Continue to dashboard without verifying". */
  onSkipVerify?: () => void;
}) {
  const [page, setPage] = useState<AuthPage>(initialPage);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [terms, setTerms] = useState(false);
  const [resetRequested, setResetRequested] = useState(false);
  const [verifyCode, setVerifyCode] = useState("");
  const [googleNote, setGoogleNote] = useState(false);

  const go = (p: AuthPage) => {
    setPage(p);
    setError("");
    setNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const register = useMutation({
    mutationFn: async () => await api.register({ fullName, email, password }),
    onSuccess: (r) => onAuth(r.token),
    onError: (e) => setError(e.message),
  });
  const login = useMutation({
    mutationFn: async () => await api.login({ email, password }),
    onSuccess: (r) => onAuth(r.token),
    onError: (e) => setError(e.message),
  });
  const reqReset = useMutation({
    mutationFn: async () => await api.requestPasswordReset({ email }),
    onSuccess: () => {
      setResetRequested(true);
      setError("");
    },
    onError: (e) => setError(e.message),
  });
  const verify = useMutation({
    mutationFn: async () => await api.verifyEmail({ email, code: verifyCode }),
    onSuccess: (r) => onAuth(r.token),
    onError: (e) => setError(e.message),
  });
  const resend = useMutation({
    mutationFn: async () => await api.resendVerification({ email }),
    onSuccess: () =>
      setNotice(
        "A fresh verification code was requested for your email. Check your inbox (and spam folder).",
      ),
    onError: (e) => setError(e.message),
  });
  const googleCfgQ = useQuery({
    queryKey: ["google-config"],
    queryFn: () => api.getGoogleConfig(),
  });
  const googleLogin = useMutation({
    mutationFn: async (idToken: string) => await api.googleLogin({ idToken }),
    onSuccess: (r) => onAuth(r.token),
    onError: (e) => setError(e.message),
  });
  const busy = register.isPending || login.isPending;
  const googleConfigured =
    googleCfgQ.data?.configured === true && !!googleCfgQ.data?.clientId;

  const googleBtn = googleConfigured ? (
    <div>
      <GoogleSignInButton
        clientId={googleCfgQ.data?.clientId ?? ""}
        onCredential={(t) => {
          setError("");
          googleLogin.mutate(t);
        }}
        onError={(m) => setError(m)}
      />
      {googleLogin.isPending && (
        <p className="mt-2 text-center text-xs text-[#a78bfa]">
          Verifying your Google sign-in on Applyra&apos;s server…
        </p>
      )}
      <p className="mt-2 text-center text-[11px] leading-relaxed text-[#6d6a80]">
        Google confirms your verified email with Applyra&apos;s server before
        any session is created. A new Google sign-in creates your own account
        under that email; an existing blocked account stays blocked.
      </p>
    </div>
  ) : (
    <div>
      <button
        type="button"
        onClick={() => setGoogleNote(true)}
        className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#2c2942] bg-white px-4 py-3 text-sm font-semibold text-[#1f1f23] transition hover:bg-[#ececf1] active:scale-[.99]"
        aria-label="Continue with Google"
      >
        <span aria-hidden className="text-base font-extrabold" style={{ color: "#4285F4" }}>
          G
        </span>{" "}
        Continue with Google
      </button>
      {googleNote && (
        <p className="anim-in mt-2 rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-3 py-2 text-xs leading-relaxed text-[#fcd34d]">
          Google sign-in is ready in Applyra&apos;s code but not active yet:
          the operator still needs to create a Google Cloud OAuth client and
          set GOOGLE_CLIENT_ID on Applyra&apos;s server (with this site&apos;s
          origin under Authorized JavaScript origins). Until then no Google
          login can honestly be offered — use email + password below, which
          works fully today.
        </p>
      )}
    </div>
  );
  const errBox = error ? (
    <p
      role="alert"
      className="rounded-xl border border-[#ef4444]/40 bg-[#ef4444]/10 px-3 py-2 text-[13px] text-[#fca5a5]"
    >
      {error}
    </p>
  ) : null;
  const noteBox = notice ? (
    <p className="rounded-xl border border-[#22c55e]/40 bg-[#22c55e]/10 px-3 py-2 text-[13px] text-[#86efac]">
      {notice}
    </p>
  ) : null;

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <button onClick={() => go("home")} aria-label="Applyra home">
        <Logo />
      </button>
      <div className="flex items-center gap-2">
        <span className="hidden rounded-full border border-[#8b5cf6]/40 bg-[#8b5cf6]/10 px-3 py-1 text-xs font-medium text-[#c4b5fd] lg:block">
          First application FREE · then $9.99
        </span>
        <button onClick={() => go("login")} className={btnGhost}>
          Log in
        </button>
        <button onClick={() => go("register")} className={btnPrimary}>
          Sign Up — Create Account
        </button>
      </div>
    </header>
  );

  const cardShell = (title: string, sub: string, children: ReactNode) => (
    <div className="relative overflow-hidden">
      <div className="ambient pointer-events-none absolute -top-32 left-1/4 h-96 w-96 rounded-full bg-[#8b5cf6]/20 blur-3xl" />
      <div className="relative mx-auto max-w-6xl px-5 pt-8 pb-4">
        {header}
        <div className="anim-in mx-auto mt-12 w-full max-w-md">
          <div className="rounded-3xl border border-[#2c2942] bg-[#171522]/90 p-6 shadow-2xl shadow-black/50 backdrop-blur">
            <h1 className="text-2xl font-bold text-white">{title}</h1>
            <p className="mt-1 text-sm text-[#a1a1aa]">{sub}</p>
            <div className="mt-5 space-y-3.5">{children}</div>
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );

  if (page === "login")
    return cardShell(
      "Welcome back",
      "Log in with your Applyra email. Private pages always ask you to log in first — your session stays signed in on this device until you log out.",
      <>
        {googleBtn}
        <div className="flex items-center gap-3 text-xs text-[#6d6a80]">
          <span className="h-px flex-1 bg-[#262335]" />
          or with email
          <span className="h-px flex-1 bg-[#262335]" />
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (!email.includes("@")) {
              setError("Please enter a valid email address.");
              return;
            }
            login.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label htmlFor="login-email" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
            />
          </div>
          <div>
            <label htmlFor="login-pass" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Password
            </label>
            <div className="relative">
              <input
                id="login-pass"
                type={showPw ? "text" : "password"}
                className={`${inputCls} pr-16`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Your password"
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowPw(!showPw)}
                aria-label={showPw ? "Hide password" : "Show password"}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-medium text-[#a78bfa] hover:text-white"
              >
                {showPw ? "Hide" : "Show"}
              </button>
            </div>
          </div>
          {noteBox}
          {errBox}
          <button type="submit" disabled={busy} className={`${btnPrimary} w-full py-3`}>
            {login.isPending ? "Logging in…" : "Log in to my dashboard"}
          </button>
        </form>
        <div className="flex items-center justify-between text-xs">
          <button onClick={() => go("forgot")} className="text-[#a78bfa] hover:text-white">
            Forgot password?
          </button>
          <span className="text-[#6d6a80]">Session is remembered on this device</span>
        </div>
        <p className="text-center text-xs text-[#6d6a80]">
          Email not verified yet?{" "}
          <button onClick={() => go("verify")} className="font-semibold text-[#a78bfa] hover:text-white">
            Verify your email
          </button>
        </p>
        <p className="text-center text-xs text-[#6d6a80]">
          New to Applyra?{" "}
          <button onClick={() => go("register")} className="font-semibold text-[#a78bfa] hover:text-white">
            Create an account
          </button>
        </p>
      </>,
    );

  if (page === "register")
    return cardShell(
      "Create your account",
      "Your dashboard will show your own legal name — the one you register with here. No one else's name ever appears in your account.",
      <>
        {googleBtn}
        <div className="flex items-center gap-3 text-xs text-[#6d6a80]">
          <span className="h-px flex-1 bg-[#262335]" />
          or with email
          <span className="h-px flex-1 bg-[#262335]" />
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (fullName.trim().length < 2) {
              setError("Please enter your full legal name.");
              return;
            }
            if (!email.includes("@")) {
              setError("Please enter a valid email address.");
              return;
            }
            if (password.length < 6) {
              setError("Password must be at least 6 characters.");
              return;
            }
            if (password !== confirmPassword) {
              setError("Passwords do not match. Re-enter your password in both fields.");
              return;
            }
            if (!terms) {
              setError("Please agree to the Terms of Service and Privacy Policy to create your account.");
              return;
            }
            register.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label htmlFor="reg-name" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Legal full name
            </label>
            <input
              id="reg-name"
              className={inputCls}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Your legal full name, as on your passport"
              autoComplete="name"
            />
          </div>
          <div>
            <label htmlFor="reg-email" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Email address
            </label>
            <input
              id="reg-email"
              type="email"
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
            />
          </div>
          <div>
            <label htmlFor="reg-pass" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Password
            </label>
            <div className="relative">
              <input
                id="reg-pass"
                type={showPw ? "text" : "password"}
                className={`${inputCls} pr-16`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPw(!showPw)}
                aria-label={showPw ? "Hide password" : "Show password"}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-medium text-[#a78bfa] hover:text-white"
              >
                {showPw ? "Hide" : "Show"}
              </button>
            </div>
          </div>
          <div>
            <label htmlFor="reg-confirm" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Confirm password
            </label>
            <input
              id="reg-confirm"
              type={showPw ? "text" : "password"}
              className={inputCls}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat your password"
              autoComplete="new-password"
            />
          </div>
          <label
            htmlFor="reg-terms"
            className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-relaxed text-[#c9c6d8]"
          >
            <input
              id="reg-terms"
              type="checkbox"
              checked={terms}
              onChange={(e) => setTerms(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#8b5cf6]"
            />
            I agree to Applyra&apos;s Terms of Service and Privacy Policy, and I
            understand my data is stored only in my own account.
          </label>
          {errBox}
          <button type="submit" disabled={busy} className={`${btnPrimary} w-full py-3`}>
            {register.isPending ? "Creating your account…" : "Sign Up Free — first application FREE"}
          </button>
        </form>
        <p className="text-xs leading-relaxed text-[#6d6a80]">
          Email verification: Applyra generates a verification code for your
          email at sign-up. If the code has not arrived, you can enter it from
          the Verify email screen — your dashboard works while verification
          is pending.
        </p>
        <p className="text-center text-xs text-[#6d6a80]">
          Already registered?{" "}
          <button onClick={() => go("login")} className="font-semibold text-[#a78bfa] hover:text-white">
            Log in
          </button>
        </p>
      </>,
    );

  if (page === "forgot")
    return cardShell(
      "Reset your password",
      "Enter your account email and Applyra will generate a reset code for that account.",
      <>
        {!resetRequested ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setError("");
              if (!email.includes("@")) {
                setError("Please enter a valid email address.");
                return;
              }
              reqReset.mutate();
            }}
            className="space-y-3.5"
          >
            <div>
              <label htmlFor="fp-email" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
                Account email
              </label>
              <input
                id="fp-email"
                type="email"
                className={inputCls}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
              />
            </div>
            {errBox}
            <button type="submit" disabled={reqReset.isPending} className={`${btnPrimary} w-full py-3`}>
              {reqReset.isPending ? "Generating reset code…" : "Generate password reset code"}
            </button>
          </form>
        ) : (
          <div className="anim-in rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-4 py-3">
            <p className="text-sm font-semibold text-[#fcd34d]">
              Reset code generated for {email}
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-[#e9e6f5]">
              Reset codes are delivered only to the account&apos;s own email
              address — never shown on screen, for your security. If the email
              has not arrived, check your spam folder; delivery depends on the
              server&apos;s email service. If you are locked out, open a
              support ticket from a signed-in device or contact the platform
              owner.
            </p>
          </div>
        )}
        <p className="text-center text-xs text-[#6d6a80]">
          <button onClick={() => go("login")} className="font-semibold text-[#a78bfa] hover:text-white">
            Back to log in
          </button>
        </p>
      </>,
    );

  if (page === "verify")
    return cardShell(
      "Verify your email",
      "Enter the 6-digit code Applyra sent to your email at sign-up. The code is delivered by email only — never shown on screen.",
      <>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (!email.includes("@")) {
              setError("Please enter the email you registered with.");
              return;
            }
            if (verifyCode.trim().length < 4) {
              setError("Enter the 6-digit verification code from your email.");
              return;
            }
            verify.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label htmlFor="vf-email" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Account email
            </label>
            <input
              id="vf-email"
              type="email"
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
            />
          </div>
          <div>
            <label htmlFor="vf-code" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              6-digit verification code
            </label>
            <input
              id="vf-code"
              className={inputCls}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={verifyCode}
              onChange={(e) => setVerifyCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 10))}
              placeholder="123456"
            />
          </div>
          {noteBox}
          {errBox}
          <button type="submit" disabled={verify.isPending} className={`${btnPrimary} w-full py-3`}>
            {verify.isPending ? "Verifying…" : "Verify my email"}
          </button>
        </form>
        <button
          onClick={() => {
            setError("");
            if (!email.includes("@")) {
              setError("Enter your account email first.");
              return;
            }
            resend.mutate();
          }}
          disabled={resend.isPending}
          className={`${btnGhost} w-full`}
        >
          {resend.isPending ? "Requesting…" : "Resend verification code"}
        </button>
        {onSkipVerify && (
          <button onClick={onSkipVerify} className={`${btnGhost} w-full`}>
            Continue to dashboard without verifying
          </button>
        )}
        <p className="text-xs leading-relaxed text-[#6d6a80]">
          No code arrived? Email delivery depends on the server&apos;s email
          service (Supabase SMTP). Your account and dashboard still work
          while verification is pending.
        </p>
        <p className="text-center text-xs text-[#6d6a80]">
          <button onClick={() => go("login")} className="font-semibold text-[#a78bfa] hover:text-white">
            Back to log in
          </button>
        </p>
      </>,
    );

  /* ------------------------------- landing ------------------------------- */
  return (
    <div className="relative overflow-hidden">
      <div className="ambient pointer-events-none absolute -top-32 left-1/4 h-96 w-96 rounded-full bg-[#8b5cf6]/20 blur-3xl" />
      <div className="ambient pointer-events-none absolute top-40 right-0 h-72 w-72 rounded-full bg-[#5b21b6]/20 blur-3xl" style={{ animationDelay: "-6s" }} />
      <div className="relative mx-auto max-w-6xl px-5 pt-8 pb-4">
        {header}
        <div className="mt-12 grid items-center gap-10 lg:grid-cols-2">
          <div className="anim-in">
            <h1 className="text-4xl font-extrabold leading-[1.08] tracking-tight text-white sm:text-5xl">
              Your Applications.
              <br />
              <span className="bg-gradient-to-r from-[#a78bfa] to-[#8b5cf6] bg-clip-text text-transparent">
                Our AI.
              </span>{" "}
              Your Future.
            </h1>
            <p className="mt-5 max-w-md text-base leading-relaxed text-[#a1a1aa]">
              Upload your documents{" "}
              <strong className="text-white">once</strong>. Applyra AI checks
              your eligibility, prepares each application you authorize, and
              works inside a private workspace that only you can see.
            </p>
            <ul className="stagger mt-7 space-y-3 text-sm text-[#d6d3e8]">
              {[
                "🔒 Your data is saved only in your own account — never visible to another student",
                "🪪 One identity, one account: a second account with the same passport/CNIC is blocked directly",
                "🖥️ Every student gets a fully isolated AI workspace and screen — yours is private to you",
                "🛑 STOP AI NOW halts the AI instantly, any time",
                "✅ Applyra never bypasses CAPTCHA, OTP or MFA — and never submits without your authorization",
              ].map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            <div className="mt-7 flex flex-wrap gap-3">
              <button onClick={() => go("register")} className={`${btnPrimary} px-6 py-3 text-base`}>
                Sign Up — Create free account →
              </button>
              <button onClick={() => go("login")} className={`${btnGhost} px-6 py-3 text-base`}>
                Log in
              </button>
            </div>
            <div className="stagger mt-8 grid max-w-md grid-cols-3 gap-3">
              {[
                ["1", "Upload once"],
                ["10", "Guided stages"],
                ["$9.99", "Per extra application"],
              ].map(([n, l]) => (
                <div key={l} className="rounded-2xl border border-[#262335] bg-[#171522]/80 p-3 text-center">
                  <p className="text-xl font-bold text-white">{n}</p>
                  <p className="mt-0.5 text-[11px] text-[#a1a1aa]">{l}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="anim-in" style={{ animationDelay: ".1s" }}>
            <div className="rounded-3xl border border-[#2c2942] bg-[#171522]/90 p-6 shadow-2xl shadow-black/50 backdrop-blur">
              <h2 className="text-lg font-bold text-white">How it works</h2>
              <ol className="mt-4 space-y-3.5">
                {[
                  ["1", "Create your account", "Sign up with your own email and legal name, verify your email, and log in. Your dashboard shows only your name and your data."],
                  ["2", "Upload documents once", "Passport, transcripts, CV — stored privately in your vault and reused for every application."],
                  ["3", "Pick & check eligibility", "Choose a scholarship; Applyra compares it with your real profile and explains every result."],
                  ["4", "Authorize one application", "Nothing moves without your explicit authorization for that exact application."],
                  ["5", "Watch your private workspace", "Applyra AI prepares everything it may; declarations, CAPTCHA and final submit stay yours. STOP AI NOW any time."],
                ].map(([n, t, b]) => (
                  <li key={n} className="flex gap-3">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#8b5cf6] text-xs font-bold text-white">
                      {n}
                    </span>
                    <span>
                      <strong className="block text-sm text-white">{t}</strong>
                      <span className="text-[13px] leading-relaxed text-[#a1a1aa]">{b}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <div className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-[#11101a] p-4 text-center">
                  <p className="text-xs text-[#a1a1aa]">First eligible application</p>
                  <p className="mt-1 text-2xl font-extrabold text-[#4ade80]">FREE</p>
                  <p className="text-[11px] text-[#6d6a80]">once per verified student</p>
                </div>
                <div className="rounded-2xl bg-[#11101a] p-4 text-center">
                  <p className="text-xs text-[#a1a1aa]">Every application after that</p>
                  <p className="mt-1 text-2xl font-extrabold text-white">$9.99</p>
                  <p className="text-[11px] text-[#6d6a80]">per application · no subscription</p>
                </div>
              </div>
              <button onClick={() => go("register")} className={`${btnPrimary} mt-5 w-full py-3`}>
                Create my free account
              </button>
            </div>
          </div>
        </div>
      </div>
      <div className="relative mx-auto max-w-6xl px-5 pt-14">
        <section aria-label="Opportunities">
          <h2 className="text-2xl font-bold text-white">Opportunities</h2>
          <p className="mt-1 text-sm text-[#a1a1aa]">
            Real programmes from official sources. Create an account to check
            your eligibility against your own profile.
          </p>
          <div className="stagger mt-5 grid gap-4 md:grid-cols-2">
            {OPPORTUNITIES.map((o) => (
              <article key={o.id} className="rounded-2xl border border-[#262335] bg-[#171522] p-5 card-hover">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-bold text-white">{o.name}</h3>
                  <span className="shrink-0 rounded-full bg-[#8b5cf6]/15 px-2.5 py-1 text-[11px] font-semibold text-[#c4b5fd]">
                    {o.level}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#a1a1aa]">
                  {o.provider} · {o.country}
                </p>
                <p className="mt-2.5 text-sm leading-relaxed text-[#c9c6d8]">{o.funding}</p>
                <button
                  onClick={() => go("register")}
                  className="mt-4 rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#7c4dff] px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110"
                >
                  Create account to apply →
                </button>
              </article>
            ))}
          </div>
        </section>
        <section aria-label="Pricing" className="mt-12">
          <h2 className="text-2xl font-bold text-white">Pricing</h2>
          <div className="stagger mt-5 grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-[#22c55e]/40 bg-[#171522] p-6">
              <p className="text-sm text-[#a1a1aa]">Your first eligible application</p>
              <p className="mt-2 text-4xl font-extrabold text-[#4ade80]">FREE</p>
              <p className="mt-2 text-sm text-[#a1a1aa]">
                Once per verified student identity — not per email. Duplicate
                identities are blocked, so the free credit cannot be claimed
                twice.
              </p>
            </div>
            <div className="rounded-2xl border border-[#262335] bg-[#171522] p-6">
              <p className="text-sm text-[#a1a1aa]">Every application after that</p>
              <p className="mt-2 text-4xl font-extrabold text-white">$9.99</p>
              <p className="mt-2 text-sm text-[#a1a1aa]">
                Per application · no subscription · retrying the same
                application never charges again. University application fees
                are separate.
              </p>
            </div>
          </div>
        </section>
        <section aria-label="Questions" className="mt-12">
          <h2 className="text-2xl font-bold text-white">Questions</h2>
          <div className="mt-4 space-y-3">
            {[
              ["Is my information visible to other students?", "Never. Every student has a separate account, vault, workspace and live screen. Your data is saved only in your account."],
              ["What if someone creates a second account with my documents?", "That account is blocked directly, receives no free credit, and is flagged for Super Admin review. Your verified account is unaffected."],
              ["Does Applyra submit applications by itself?", "No. You authorize each application individually, and legal declarations, CAPTCHA/OTP and the final submit on the official portal are always completed by you."],
            ].map(([q, a]) => (
              <div key={q} className="rounded-2xl border border-[#262335] bg-[#171522] p-5">
                <h3 className="font-semibold text-white">{q}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#a1a1aa]">{a}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
      <Footer />
    </div>
  );
}
