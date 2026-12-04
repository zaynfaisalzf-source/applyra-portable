/**
 * Shared UI primitives ported from applyra-2's client/src/App.tsx:
 * theme classes, Logo, Footer (with the required owner/copyright lines),
 * formatting helpers, the count-up hook and StatCard.
 * No Muse branding anywhere.
 */
import { useEffect, useState } from "react";

export const inputCls =
  "w-full rounded-xl border border-[#2c2942] bg-[#11101a] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6d6a80] outline-none focus:border-[#8b5cf6] focus:ring-2 focus:ring-[#8b5cf6]/30 transition";
export const btnPrimary =
  "rounded-xl bg-gradient-to-r from-[#8b5cf6] to-[#7c4dff] px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#8b5cf6]/25 transition hover:brightness-110 active:scale-[.98] disabled:opacity-50 disabled:pointer-events-none";
export const btnGhost =
  "rounded-xl border border-[#2c2942] bg-[#171522] px-4 py-2.5 text-sm font-medium text-[#d6d3e8] transition hover:border-[#8b5cf6]/60 hover:text-white active:scale-[.98] disabled:opacity-50";
export const cardCls = "rounded-2xl border border-[#262335] bg-[#171522] p-5";

export function fmtSize(n: number) {
  return n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(2)} MB`;
}

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function useCountUp(target: number, ms = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      setV(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

export function Logo({ size = 34 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        className="grid place-items-center rounded-xl bg-gradient-to-br from-[#8b5cf6] to-[#5b21b6] font-extrabold text-white shadow-lg shadow-[#8b5cf6]/40"
        style={{ width: size, height: size, fontSize: size * 0.52 }}
      >
        A
      </span>
      <span className="text-lg font-bold tracking-tight text-white">
        Applyra
      </span>
    </span>
  );
}

const LEGAL_TEXT: Record<string, string> = {
  "Terms of Service":
    "By using Applyra you agree to provide truthful information, to authorize each application individually, and to complete legal declarations and final submissions personally where an institution requires it. Applyra may pause or block accounts that violate the one-identity-one-account rule.",
  "Privacy Policy":
    "Your profile, documents and applications are stored under your own account and are never visible to other students. Documents are fingerprinted (SHA-256) only to detect duplicate identities. You can export everything Applyra holds about you from Security & Privacy at any time.",
  "Cookie Policy":
    "Applyra uses only the storage needed to keep you signed in on this device. No advertising or cross-site tracking cookies are used.",
  "Refund Policy":
    "The first eligible application is free. The $9.99 service fee applies per additional application and is recorded once per application — retrying the same application never charges again. If Applyra cannot process a paid application at all, the fee for that application is refunded; university application fees charged by institutions are separate and follow the institution's own policy.",
  Disclaimer:
    "Applyra is an independent application assistance platform and is not affiliated with, endorsed by, or officially connected to any university, scholarship provider, or government institution unless explicitly stated. Admission and scholarship decisions are made solely by the respective institutions.",
  "About Us":
    "Applyra is an AI-powered platform designed to simplify university and scholarship applications. Students upload their documents once, and Applyra AI prepares each authorized application in a private, isolated workspace.",
  "How It Works":
    "1) Create your account. 2) Complete your profile. 3) Upload documents once to your private vault. 4) Pick an opportunity and check eligibility. 5) Authorize that one application. 6) Watch Applyra AI prepare it in your private workspace — and press STOP AI NOW any time.",
  Pricing:
    "First eligible application: FREE (once per verified identity). Every additional application: $9.99. University application fees are separate and are never mixed with Applyra's service fee.",
  "Contact Us":
    "Use the Support section inside your dashboard to open a ticket — it is saved to your account and answered by the Applyra team.",
};

export function Footer() {
  const [open, setOpen] = useState<string | null>(null);
  const link = (label: string) => (
    <li key={label}>
      <button
        onClick={() => setOpen(open === label ? null : label)}
        className="group relative py-1 text-sm text-[#a1a1aa] transition hover:text-white"
        aria-expanded={open === label}
      >
        {label}
        <span className="absolute -bottom-0.5 left-0 h-px w-0 bg-gradient-to-r from-[#8b5cf6] to-[#c4b5fd] transition-all duration-300 group-hover:w-full" />
      </button>
      {open === label && (
        <p className="anim-in mt-1 max-w-md rounded-xl border border-[#262335] bg-[#11101a] p-3 text-xs leading-relaxed text-[#c9c6d8]">
          {LEGAL_TEXT[label]}
        </p>
      )}
    </li>
  );
  return (
    <footer className="relative mt-14 overflow-x-hidden border-t border-[#1d1b2c] bg-[#050508]">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#8b5cf6] to-transparent" />
      <div className="pointer-events-none absolute -top-24 left-1/2 h-48 w-[560px] -translate-x-1/2 rounded-full bg-[#8b5cf6]/10 blur-3xl" />
      <div className="relative mx-auto max-w-6xl px-5 py-12">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <Logo />
            <p className="mt-2 text-sm font-medium text-[#c4b5fd]">
              Your Applications. Our AI. Your Future.
            </p>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-[#a1a1aa]">
              Applyra is an AI-powered platform designed to simplify university
              and scholarship applications.
            </p>
          </div>
          <nav aria-label="Quick links">
            <h3 className="text-sm font-semibold text-white">Quick Links</h3>
            <ul className="mt-3 space-y-1">
              {["About Us", "How It Works", "Pricing", "Contact Us"].map(link)}
            </ul>
          </nav>
          <nav aria-label="Legal">
            <h3 className="text-sm font-semibold text-white">Legal</h3>
            <ul className="mt-3 space-y-1">
              {[
                "Terms of Service",
                "Privacy Policy",
                "Cookie Policy",
                "Refund Policy",
                "Disclaimer",
              ].map(link)}
            </ul>
          </nav>
        </div>
        <div className="mt-10 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-[#262335] bg-[#0d0c16] p-5">
            <h3 className="text-sm font-semibold text-white">
              ⚖️ Important Disclaimer
            </h3>
            <p className="mt-2 text-[13px] leading-relaxed text-[#a1a1aa]">
              Applyra is an independent application assistance platform and is
              not affiliated with, endorsed by, or officially connected to any
              university, scholarship provider, or government institution
              unless explicitly stated. Admission and scholarship decisions are
              made solely by the respective institutions.
            </p>
          </div>
          <div className="rounded-2xl border border-[#262335] bg-[#0d0c16] p-5">
            <h3 className="text-sm font-semibold text-white">
              🤖 AI &amp; Application Disclaimer
            </h3>
            <p className="mt-2 text-[13px] leading-relaxed text-[#a1a1aa]">
              AI-assisted application services are subject to document
              verification, student authorization, and the destination
              institution&apos;s policies. Application submission does not
              guarantee admission, scholarship awards, or funding.
            </p>
          </div>
        </div>
        <div className="mt-10 h-px bg-gradient-to-r from-transparent via-[#3b3654] to-transparent" />
        <div className="pt-7 text-center">
          <p className="bg-gradient-to-r from-[#c4b5fd] via-white to-[#c4b5fd] bg-clip-text text-base font-semibold text-transparent">
            Created &amp; Developed by Bilal Faisal
          </p>
          <p className="mt-2 text-sm text-[#a1a1aa]">
            © 2026 Applyra. All Rights Reserved.
          </p>
          <p className="mt-1 text-xs text-[#6d6a80]">
            © 2026 Applyra. All intellectual property rights reserved.
          </p>
        </div>
      </div>
    </footer>
  );
}

export function StatCard({
  label,
  value,
  sub,
  icon,
}: {
  label: string;
  value: number;
  sub: string;
  icon: string;
}) {
  const v = useCountUp(value);
  return (
    <div className={`${cardCls} card-hover`}>
      <div className="flex items-start justify-between">
        <p className="text-xs font-medium uppercase tracking-wide text-[#a1a1aa]">
          {label}
        </p>
        <span aria-hidden className="text-lg">
          {icon}
        </span>
      </div>
      <p className="mt-2 text-3xl font-bold text-white">{v}</p>
      <p className="mt-1 text-xs text-[#a1a1aa]">{sub}</p>
    </div>
  );
}
