/**
 * Applyra client shell — ported from applyra-2's App() (single-file SPA).
 *
 * No router: view state switches between the public AuthScreen (landing /
 * login / register / forgot-password / verify-email) and the authenticated
 * DashboardShell. The session token lives in localStorage under
 * `applyra_token` and is sent as `Authorization: Bearer <token>` by the
 * REST client (src/lib/api.ts). A 401/session error signs the user out.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, clearToken, getToken, setToken } from "./lib/api";
import { Logo } from "./lib/ui";
import { AuthScreen } from "./components/AuthScreen";
import { DashboardShell } from "./components/Dashboard";

export default function App() {
  const qc = useQueryClient();
  const [token, setTokenState] = useState<string>(() => getToken());
  // Unverified users are shown the verify screen first (see the gate
  // below); "Continue to dashboard" sets this so the dashboard still
  // works while verification is pending.
  const [skipVerify, setSkipVerify] = useState(false);

  const sessionQ = useQuery({
    queryKey: ["session"],
    queryFn: () => api.getSession(),
    enabled: !!token,
    retry: false,
  });
  useEffect(() => {
    if (sessionQ.error) {
      clearToken();
      setTokenState("");
    }
  }, [sessionQ.error]);

  const onAuth = (t: string) => {
    setToken(t);
    setTokenState(t);
    // Refetch the session so a just-completed login / registration /
    // verification is reflected immediately (notably emailVerified).
    qc.invalidateQueries({ queryKey: ["session"] });
  };
  const logout = useMutation({
    mutationFn: async () => await api.logout(),
    onSettled: () => {
      clearToken();
      setTokenState("");
      setSkipVerify(false);
      qc.clear();
    },
  });

  if (!token) {
    return (
      <div className="min-h-screen bg-[#09090f] text-white">
        <AuthScreen onAuth={onAuth} />
      </div>
    );
  }
  if (sessionQ.isPending) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#09090f]">
        <div className="text-center">
          <Logo />
          <p className="mt-4 text-sm text-[#a1a1aa]">Loading your private dashboard…</p>
        </div>
      </div>
    );
  }
  if (!sessionQ.data) {
    return (
      <div className="min-h-screen bg-[#09090f] text-white">
        <AuthScreen onAuth={onAuth} />
      </div>
    );
  }

  // Verify-first gate: a logged-in user whose email is still unverified
  // is asked for the 6-digit code DIRECTLY (instead of landing on the
  // dashboard and having to find the small banner link). The verify
  // screen offers "Continue to dashboard without verifying", so nobody
  // is locked out while email delivery is still being set up. Google
  // sign-ins skip this gate: Google already proved the email, so the
  // server marks those accounts verified.
  if (!sessionQ.data.student.emailVerified && !skipVerify) {
    return (
      <div className="min-h-screen bg-[#09090f] text-white">
        <AuthScreen
          onAuth={onAuth}
          initialPage="verify"
          initialEmail={sessionQ.data.student.email}
          onSkipVerify={() => setSkipVerify(true)}
        />
      </div>
    );
  }

  return (
    <DashboardShell session={sessionQ.data} onLogout={() => logout.mutate()} />
  );
}
