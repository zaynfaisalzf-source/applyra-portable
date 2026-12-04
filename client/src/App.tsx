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
  };
  const logout = useMutation({
    mutationFn: async () => await api.logout(),
    onSettled: () => {
      clearToken();
      setTokenState("");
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

  return (
    <DashboardShell session={sessionQ.data} onLogout={() => logout.mutate()} />
  );
}
