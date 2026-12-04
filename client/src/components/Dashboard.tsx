/**
 * Authenticated dashboard ported from applyra-2's client/src/App.tsx
 * (Overview, ProfileForm, Vault, Scholarships, Applications, Workspace,
 * Payments, History, Notifications, Security, Support, Super Admin,
 * AI assistant, and the sidebar/mobile shell).
 *
 * Transport changed: every `api.*` call is now a typed REST call (see
 * src/lib/api.ts); the session token is no longer passed as an argument —
 * the client reads it from localStorage and sends
 * `Authorization: Bearer <token>`.
 *
 * Changes vs applyra-2 (all documented in PORTING-NOTES.md):
 * - Vault uploads use multipart FormData instead of base64 JSON.
 * - Vault rows gain a Download button (GET /api/documents/:id/download).
 * - The workspace renders the 10-stage list honestly: the server only
 *   advances to stage 7 ("Awaiting student action"); stages 8–10 are
 *   student-only steps on the official portal and are labelled as such.
 * - The email-verification banner gains an inline verify panel
 *   (6-digit code + resend), mapping to the verifyEmail /
 *   resendVerification endpoints the original exposed but never rendered.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  type ApplicationRow,
  type Session,
  type VaultDocument,
} from "../lib/api";
import {
  ACCEPTED,
  DOC_CATEGORIES,
  FEE_PKR_DISPLAY,
  FEE_USD,
  MAX_ADVANCE_STAGE,
  OPPORTUNITIES,
  STAGES,
  type Opportunity,
} from "../lib/data";
import {
  btnGhost,
  btnPrimary,
  cardCls,
  Footer,
  fmtDate,
  fmtSize,
  inputCls,
  Logo,
  StatCard,
} from "../lib/ui";

/* -------------------------------- overview -------------------------------- */

function VerifyEmailPanel({
  email,
  onVerified,
}: {
  email: string;
  onVerified: () => void;
}) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const verify = useMutation({
    mutationFn: async () => await api.verifyEmail({ email, code }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["session"] });
      onVerified();
    },
    onError: (e) => setErr(e.message),
  });
  const resend = useMutation({
    mutationFn: async () => await api.resendVerification({ email }),
    onSuccess: () =>
      setMsg("A fresh code was requested — check your inbox (and spam folder)."),
    onError: (e) => setErr(e.message),
  });
  return (
    <div className="relative mt-3 max-w-lg rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/10 p-3">
      <p className="text-xs font-semibold text-[#fcd34d]">
        Verify your email — {email}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-[#e9e6f5]">
        Enter the 6-digit code sent to your email. Delivery depends on the
        server&apos;s email service; your account works normally while
        verification is pending.
      </p>
      <form
        className="mt-2.5 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setErr("");
          setMsg("");
          if (code.trim().length < 4) {
            setErr("Enter the 6-digit code from your email.");
            return;
          }
          verify.mutate();
        }}
      >
        <input
          aria-label="Verification code"
          className={`${inputCls} w-36`}
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) =>
            setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 10))
          }
          placeholder="123456"
        />
        <button type="submit" disabled={verify.isPending} className={btnPrimary}>
          {verify.isPending ? "Verifying…" : "Verify"}
        </button>
        <button
          type="button"
          onClick={() => {
            setErr("");
            setMsg("");
            resend.mutate();
          }}
          disabled={resend.isPending}
          className={btnGhost}
        >
          {resend.isPending ? "Requesting…" : "Resend code"}
        </button>
      </form>
      {err && (
        <p role="alert" className="mt-2 text-xs text-[#fca5a5]">
          {err}
        </p>
      )}
      {msg && <p className="mt-2 text-xs text-[#86efac]">{msg}</p>}
    </div>
  );
}

function Overview({
  session,
  go,
}: {
  session: Session;
  go: (s: Section) => void;
}) {
  const [showVerify, setShowVerify] = useState(false);
  const [verifiedNote, setVerifiedNote] = useState("");
  const c = session.counts;
  const pct =
    c.documents === 0 ? 0 : Math.round((c.verifiedDocuments / c.documents) * 100);
  const profileDone = [
    session.profile.nationality,
    session.profile.degree,
    session.profile.cgpa,
    session.profile.passport || session.profile.cnic,
  ].filter(Boolean).length;
  return (
    <div>
      <div className="anim-in relative overflow-hidden rounded-3xl border border-[#2c2942] bg-gradient-to-br from-[#241b3a] via-[#171522] to-[#11101a] p-6">
        <div className="ambient pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-[#8b5cf6]/25 blur-3xl" />
        <p className="relative text-sm text-[#c4b5fd]">Welcome back,</p>
        <h2 className="relative mt-1 text-2xl font-bold text-white sm:text-3xl">
          {session.student.fullName}
        </h2>
        <p className="relative mt-2 max-w-lg text-sm text-[#a1a1aa]">
          Your documents, applications and AI workspace live only in this
          account. No other student can see any of it.
        </p>
        {!session.student.emailVerified && (
          <>
            <p className="relative mt-3 max-w-lg rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-3 py-2 text-xs leading-relaxed text-[#fcd34d]">
              Email verification is pending for {session.student.email}: if no
              verification email arrived, check your spam folder or request a
              new code below. Your account, documents and applications work
              normally.
            </p>
            <div className="relative mt-2">
              <button
                onClick={() => setShowVerify(!showVerify)}
                className={btnGhost}
                aria-expanded={showVerify}
              >
                {showVerify ? "Hide verification" : "Verify my email"}
              </button>
            </div>
            {showVerify && (
              <VerifyEmailPanel
                email={session.student.email}
                onVerified={() => {
                  setShowVerify(false);
                  setVerifiedNote("Email verified — thank you.");
                }}
              />
            )}
          </>
        )}
        {verifiedNote && (
          <p className="relative mt-3 max-w-lg rounded-xl border border-[#22c55e]/40 bg-[#22c55e]/10 px-3 py-2 text-xs text-[#86efac]">
            {verifiedNote}
          </p>
        )}
        <div className="relative mt-4 flex flex-wrap gap-2">
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              session.student.freeCreditAvailable
                ? "bg-[#22c55e]/15 text-[#4ade80] border border-[#22c55e]/30"
                : "bg-[#171522] text-[#a1a1aa] border border-[#2c2942]"
            }`}
          >
            {session.student.freeCreditAvailable
              ? "🎁 1 FREE application credit available"
              : "Free credit used · next application $9.99"}
          </span>
          <span className="rounded-full border border-[#22c55e]/30 bg-[#22c55e]/10 px-3 py-1 text-xs font-semibold text-[#4ade80]">
            🖥️ Private screen — only you can see this
          </span>
        </div>
      </div>
      <div className="stagger mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total applications" value={c.applications} sub="Across all opportunities" icon="📨" />
        <StatCard label="In progress" value={c.inProgress} sub="Being prepared by Applyra AI" icon="⚙️" />
        <StatCard label="Vault documents" value={c.documents} sub={`${c.verifiedDocuments} verified`} icon="🗂️" />
        <StatCard label="Pending payments" value={c.pendingPayments} sub="$9.99 per extra application" icon="💳" />
      </div>
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <div className={`${cardCls} anim-in`}>
          <h3 className="font-semibold text-white">Document verification</h3>
          <div className="mt-4 flex items-center gap-5">
            <div className="relative h-24 w-24 shrink-0" role="img" aria-label={`${pct}% of documents verified`}>
              <svg viewBox="0 0 80 80" className="h-24 w-24 -rotate-90">
                <circle cx="40" cy="40" r="34" fill="none" stroke="#262335" strokeWidth="8" />
                <circle
                  cx="40"
                  cy="40"
                  r="34"
                  fill="none"
                  stroke="#8b5cf6"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={`${(pct / 100) * 213.6} 213.6`}
                  style={{ transition: "stroke-dasharray 1s ease" }}
                />
              </svg>
              <span className="absolute inset-0 grid place-items-center text-lg font-bold text-white">
                {pct}%
              </span>
            </div>
            <div className="text-sm text-[#a1a1aa]">
              <p>
                {c.documents === 0
                  ? "Your vault is empty. Upload your documents once — Applyra reuses them for every application."
                  : `${c.verifiedDocuments} of ${c.documents} documents verified and fingerprinted.`}
              </p>
              <button onClick={() => go("vault")} className={`${btnPrimary} mt-3`}>
                Open Document Vault
              </button>
            </div>
          </div>
        </div>
        <div className={`${cardCls} anim-in`} style={{ animationDelay: ".08s" }}>
          <h3 className="font-semibold text-white">Get started</h3>
          <ul className="mt-3 space-y-2.5 text-sm">
            <li className="flex items-center justify-between gap-3">
              <span className="text-[#d6d3e8]">{profileDone >= 3 ? "✅" : "⬜"} Complete your profile</span>
              <button onClick={() => go("profile")} className="font-medium text-[#a78bfa] hover:text-white">
                Profile →
              </button>
            </li>
            <li className="flex items-center justify-between gap-3">
              <span className="text-[#d6d3e8]">{c.documents > 0 ? "✅" : "⬜"} Upload documents once</span>
              <button onClick={() => go("vault")} className="font-medium text-[#a78bfa] hover:text-white">
                Vault →
              </button>
            </li>
            <li className="flex items-center justify-between gap-3">
              <span className="text-[#d6d3e8]">⬜ Find a scholarship &amp; check eligibility</span>
              <button onClick={() => go("scholarships")} className="font-medium text-[#a78bfa] hover:text-white">
                Find →
              </button>
            </li>
            <li className="flex items-center justify-between gap-3">
              <span className="text-[#d6d3e8]">⬜ Authorize your first (free) application</span>
              <button onClick={() => go("applications")} className="font-medium text-[#a78bfa] hover:text-white">
                Applications →
              </button>
            </li>
          </ul>
          <div className="mt-4 rounded-xl border border-[#8b5cf6]/30 bg-[#8b5cf6]/10 p-3 text-xs leading-relaxed text-[#d6d3e8]">
            🪪 <strong>One identity, one account.</strong> If a second account
            is created with the same passport, CNIC or identity documents, that
            account is <strong>blocked directly</strong> — no verification, no
            free credit — and the case is flagged for Super Admin review. Your
            first, verified account is never affected.
          </div>
        </div>
      </div>
    </div>
  );
}

/* --------------------------------- profile --------------------------------- */

const PROFILE_SECTIONS: {
  title: string;
  fields: [keyof Session["profile"], string, string?][];
}[] = [
  {
    title: "Personal information",
    fields: [
      ["dob", "Date of birth", "date"],
      ["nationality", "Nationality"],
      ["countryResidence", "Country of residence"],
      ["phone", "Phone number"],
      ["cnic", "CNIC / National ID"],
      ["passport", "Passport number"],
      ["address", "Current address"],
    ],
  },
  {
    title: "Academic information",
    fields: [
      ["currentUniversity", "Current university"],
      ["degree", "Degree (e.g. Bachelor's, Master's)"],
      ["major", "Major / field"],
      ["semester", "Current semester"],
      ["cgpa", "CGPA (0–4) or percentage"],
      ["graduationYear", "Graduation year"],
      ["languageTest", "Language test (IELTS / TOEFL / Duolingo / MOI / None)"],
      ["languageScore", "Language score / band"],
      ["achievements", "Academic achievements"],
    ],
  },
  {
    title: "Financial information",
    fields: [
      ["incomeRange", "Family income range"],
      ["sponsor", "Sponsor details"],
    ],
  },
];

function ProfileForm({ session }: { session: Session }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(session.profile);
  const [msg, setMsg] = useState("");
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    setForm(session.profile);
  }, [session.profile]);
  const save = useMutation({
    mutationFn: async () => await api.saveProfile(form),
    onSuccess: (r) => {
      setMsg(r.message);
      setBlocked(r.blocked);
      qc.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (e) => setMsg(e.message),
  });
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">My Profile</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">
          Saved only in your account. Applyra AI fills application forms from
          this — it never invents details, so keep it truthful and complete.
        </p>
      </div>
      {PROFILE_SECTIONS.map((sec) => (
        <section key={sec.title} className={`${cardCls} anim-in`}>
          <h3 className="font-semibold text-white">{sec.title}</h3>
          <div className="mt-4 grid gap-3.5 sm:grid-cols-2">
            {sec.fields.map(([key, label, type]) => (
              <div
                key={key}
                className={key === "address" || key === "achievements" ? "sm:col-span-2" : ""}
              >
                <label htmlFor={`pf-${key}`} className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
                  {label}
                </label>
                <input
                  id={`pf-${key}`}
                  type={type ?? "text"}
                  className={inputCls}
                  value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
              </div>
            ))}
          </div>
        </section>
      ))}
      {msg && (
        <p
          role="alert"
          className={`rounded-xl border px-4 py-3 text-sm ${
            blocked
              ? "border-[#ef4444]/50 bg-[#ef4444]/10 text-[#fca5a5]"
              : "border-[#22c55e]/40 bg-[#22c55e]/10 text-[#86efac]"
          }`}
        >
          {msg}
        </p>
      )}
      <button onClick={() => save.mutate()} disabled={save.isPending} className={btnPrimary}>
        {save.isPending ? "Saving…" : "Save profile to my account"}
      </button>
      <p className="text-xs text-[#6d6a80]">
        Saving a passport/CNIC that already belongs to another verified account
        will block this account directly and flag it for Super Admin review.
      </p>
    </div>
  );
}

/* ---------------------------------- vault ---------------------------------- */

const DOC_FLOW = ["Uploading", "Scanning", "AI Reading", "Verification", "Verified"];

function Vault() {
  const qc = useQueryClient();
  const docsQ = useQuery({ queryKey: ["docs"], queryFn: () => api.listDocuments() });
  const [category, setCategory] = useState(DOC_CATEGORIES[0]?.name ?? "Identity");
  const [docType, setDocType] = useState(DOC_CATEGORIES[0]?.types[0] ?? "Passport");
  const [flowStep, setFlowStep] = useState(-1);
  const [flowName, setFlowName] = useState("");
  const [msg, setMsg] = useState("");
  const [drag, setDrag] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cat = DOC_CATEGORIES.find((c) => c.name === category);

  const upload = useMutation({
    mutationFn: async (file: File) => api.uploadDocument(file, category, docType),
    onSuccess: (r) => {
      setMsg(r.message);
      qc.invalidateQueries({ queryKey: ["docs"] });
      qc.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (e) => setMsg(e.message),
  });

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    const ok = /\.(pdf|jpe?g|png|docx?)$/i.test(file.name);
    if (!ok) {
      setMsg(`"${file.name}" is not a supported format. Use PDF, JPG, PNG, DOC or DOCX.`);
      return;
    }
    setMsg("");
    setFlowName(file.name);
    setFlowStep(0);
    let step = 0;
    const iv = setInterval(() => {
      step++;
      if (step < DOC_FLOW.length - 1) setFlowStep(step);
      else {
        clearInterval(iv);
        upload.mutate(file, {
          onSettled: () => {
            setFlowStep(DOC_FLOW.length - 1);
            setTimeout(() => setFlowStep(-1), 2600);
          },
        });
      }
    }, 650);
  };
  const del = useMutation({
    mutationFn: async (id: number) => await api.deleteDocument(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["docs"] });
      qc.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (e) => setMsg(e.message),
  });
  const download = async (d: VaultDocument) => {
    setDownloadingId(d.id);
    try {
      const url = await api.downloadDocument(d.id);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Download failed. Please try again.");
    } finally {
      setDownloadingId(null);
    }
  };
  const docs = docsQ.data?.documents ?? [];
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">Smart Document Vault</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">
          Upload once — every document is stored privately in{" "}
          <strong className="text-white">your</strong> account, fingerprinted
          with SHA-256, and reused for all your applications. No other student
          can see or use your files.
        </p>
      </div>
      <div className={`${cardCls} anim-in`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="doc-cat" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Category
            </label>
            <select
              id="doc-cat"
              className={inputCls}
              value={category}
              onChange={(e) => {
                const c = DOC_CATEGORIES.find((x) => x.name === e.target.value);
                setCategory(e.target.value);
                setDocType(c?.types[0] ?? "");
              }}
            >
              {DOC_CATEGORIES.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="doc-type" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Document type
            </label>
            <select
              id="doc-type"
              className={inputCls}
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
            >
              {(cat?.types ?? []).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className={`relative mt-4 overflow-hidden rounded-2xl border-2 border-dashed p-8 text-center transition ${
            drag ? "border-[#8b5cf6] bg-[#8b5cf6]/10" : "border-[#3b3654] bg-[#11101a]"
          }`}
        >
          {flowStep >= 0 && (
            <div className="scan-line pointer-events-none absolute left-0 h-0.5 w-full bg-gradient-to-r from-transparent via-[#a78bfa] to-transparent" />
          )}
          <p className="text-3xl" aria-hidden>
            📤
          </p>
          <p className="mt-2 text-sm font-medium text-white">
            Drag &amp; drop your {docType} here, or
          </p>
          <button onClick={() => fileRef.current?.click()} className={`${btnPrimary} mt-3`}>
            Choose file
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPTED}
            className="hidden"
            aria-label="Choose a document file"
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <p className="mt-2 text-xs text-[#6d6a80]">
            PDF, JPG, PNG, DOC, DOCX · max ~5 MB · originals are kept unchanged
          </p>
          {flowStep >= 0 && (
            <div className="mx-auto mt-5 max-w-sm text-left">
              <p className="truncate text-xs text-[#c9c6d8]">{flowName}</p>
              <div className="mt-2 flex gap-1.5">
                {DOC_FLOW.map((s, i) => (
                  <span
                    key={s}
                    className={`h-1.5 flex-1 rounded-full transition-all duration-500 ${
                      i <= flowStep ? "bg-[#8b5cf6]" : "bg-[#262335]"
                    }`}
                  />
                ))}
              </div>
              <p className="mt-2 text-xs font-medium text-[#a78bfa]">{DOC_FLOW[flowStep]}…</p>
            </div>
          )}
        </div>
        {msg && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-[#8b5cf6]/30 bg-[#8b5cf6]/10 px-3 py-2 text-[13px] text-[#e9e6f5]"
          >
            {msg}
          </p>
        )}
      </div>
      <div className="stagger grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {DOC_CATEGORIES.map((c) => {
          const mine = docs.filter((d) => d.category === c.name);
          return (
            <div key={c.name} className={`${cardCls} card-hover`}>
              <h3 className="font-semibold text-white">{c.name}</h3>
              <p className="mt-1 text-xs text-[#a1a1aa]">
                {mine.length} document{mine.length === 1 ? "" : "s"} · {c.types.length} types supported
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {c.types.map((t) => (
                  <span
                    key={t}
                    className={`rounded-full px-2 py-0.5 text-[11px] ${
                      mine.some((d) => d.docType === t)
                        ? "bg-[#22c55e]/15 text-[#4ade80]"
                        : "bg-[#11101a] text-[#6d6a80]"
                    }`}
                  >
                    {mine.some((d) => d.docType === t) ? "✓ " : ""}
                    {t}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className={`${cardCls} anim-in`}>
        <h3 className="font-semibold text-white">Upload history</h3>
        {docsQ.isPending ? (
          <p className="mt-3 text-sm text-[#a1a1aa]">Loading your vault…</p>
        ) : docs.length === 0 ? (
          <p className="mt-3 text-sm text-[#a1a1aa]">
            No documents yet. Your uploads will appear here with their verification status.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[#262335]">
            {docs.map((d: VaultDocument) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-white">
                    {d.docType} <span className="font-normal text-[#a1a1aa]">· {d.fileName}</span>
                  </p>
                  <p className="text-xs text-[#6d6a80]">
                    {d.category} · {fmtSize(d.sizeBytes)} · {fmtDate(d.createdAt)}
                  </p>
                </div>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="rounded-full bg-[#22c55e]/15 px-2.5 py-1 text-[11px] font-semibold text-[#4ade80]">
                    ✓ {d.status}
                  </span>
                  <button
                    onClick={() => download(d)}
                    disabled={downloadingId === d.id}
                    aria-label={`Download ${d.docType}`}
                    className="rounded-lg border border-[#2c2942] px-2.5 py-1.5 text-xs text-[#a1a1aa] transition hover:border-[#8b5cf6]/60 hover:text-white disabled:opacity-50"
                  >
                    {downloadingId === d.id ? "Opening…" : "Download"}
                  </button>
                  <button
                    onClick={() => del.mutate(d.id)}
                    aria-label={`Remove ${d.docType}`}
                    className="rounded-lg border border-[#2c2942] px-2.5 py-1.5 text-xs text-[#a1a1aa] transition hover:border-[#ef4444]/60 hover:text-[#fca5a5]"
                  >
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ scholarships ------------------------------ */

function Scholarships({ go }: { go: (s: Section) => void }) {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Opportunity | null>(null);
  const [msg, setMsg] = useState("");
  const [calc, setCalc] = useState(3);
  const create = useMutation({
    mutationFn: async (o: Opportunity) =>
      await api.createApplication({
        opportunityId: o.id,
        opportunityName: o.name,
        country: o.country,
      }),
    onSuccess: (r, o) => {
      setMsg(
        r.usesFreeCredit
          ? `Started with your FREE credit: ${o.name}. Open it in Active Applications to authorize.`
          : `${o.name} started — it needs the $9.99 service fee, recorded once in Payments.`,
      );
      qc.invalidateQueries({ queryKey: ["apps"] });
      qc.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (e) => setMsg(e.message),
  });
  const extra = Math.max(0, calc - 1);
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">Find Scholarships</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">
          Real programmes from official sources. Deadlines and requirements
          change per cycle — always confirm on the official site before you rely
          on them.
        </p>
      </div>
      {msg && (
        <p role="alert" className="rounded-xl border border-[#8b5cf6]/30 bg-[#8b5cf6]/10 px-4 py-3 text-sm text-[#e9e6f5]">
          {msg}
        </p>
      )}
      <div className="stagger grid gap-4 md:grid-cols-2">
        {OPPORTUNITIES.map((o) => (
          <article key={o.id} className={`${cardCls} card-hover flex flex-col`}>
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-bold text-white">{o.name}</h3>
              <span className="shrink-0 rounded-full bg-[#8b5cf6]/15 px-2.5 py-1 text-[11px] font-semibold text-[#c4b5fd]">
                {o.level}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#a1a1aa]">
              {o.provider} · {o.country}
            </p>
            <p className="mt-3 text-sm leading-relaxed text-[#c9c6d8]">{o.blurb}</p>
            <p className="mt-3 rounded-xl bg-[#11101a] px-3 py-2 text-[13px] text-[#d6d3e8]">
              💰 {o.funding}
            </p>
            <p className="mt-2 text-xs text-[#a1a1aa]">
              Required documents: {o.requiredDocTypes.join(" · ")}
              {o.languageRequired ? " · Language test or MOI (per programme)" : ""}
            </p>
            <p className="mt-1 text-xs text-[#6d6a80]">
              Deadline: check the official site — it is set per cycle/programme.
            </p>
            <div className="mt-auto flex flex-wrap gap-2 pt-4">
              <button onClick={() => create.mutate(o)} disabled={create.isPending} className={btnPrimary}>
                Start application
              </button>
              <button onClick={() => setSelected(o)} className={btnGhost}>
                Check eligibility
              </button>
              {o.url && (
                <a href={o.url} target="_blank" rel="noreferrer" className={`${btnGhost} inline-flex items-center`}>
                  {o.urlLabel} ↗
                </a>
              )}
              {!o.url && (
                <span className="inline-flex items-center px-2 text-xs text-[#6d6a80]">{o.urlLabel}</span>
              )}
            </div>
          </article>
        ))}
      </div>
      {selected && <EligibilityPanel opp={selected} onClose={() => setSelected(null)} />}
      <div className={`${cardCls} anim-in`}>
        <h3 className="font-semibold text-white">Application Cost Calculator</h3>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <label htmlFor="calc-n" className="text-sm text-[#c9c6d8]">
            How many applications?
          </label>
          <input
            id="calc-n"
            type="number"
            min={1}
            max={50}
            className={`${inputCls} w-24`}
            value={calc}
            onChange={(e) => setCalc(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
          />
          <p className="text-sm text-[#a1a1aa]">
            First application <strong className="text-[#4ade80]">FREE</strong> + {extra} × $9.99 ={" "}
            <strong className="text-xl text-white">${(extra * 9.99).toFixed(2)}</strong>{" "}
            <span className="text-xs">(Applyra service fee only — university fees are separate)</span>
          </p>
        </div>
        <button onClick={() => go("payments")} className={`${btnGhost} mt-3`}>
          See pricing &amp; payments →
        </button>
      </div>
    </div>
  );
}

function EligibilityPanel({
  opp,
  onClose,
}: {
  opp: Opportunity;
  onClose: () => void;
}) {
  const check = useMutation({
    mutationFn: async () =>
      await api.checkEligibility({
        opportunityName: opp.name,
        minCgpa: opp.minCgpa,
        degreeLevels: opp.degreeLevels,
        requiredDocTypes: opp.requiredDocTypes,
        languageRequired: opp.languageRequired,
      }),
  });
  useEffect(() => {
    check.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opp.id]);
  const color =
    check.data?.verdict === "Eligible"
      ? "#4ade80"
      : check.data?.verdict === "Not eligible"
        ? "#f87171"
        : "#fbbf24";
  return (
    <div className="anim-in rounded-2xl border border-[#8b5cf6]/40 bg-[#171522] p-5" role="dialog" aria-label={`Eligibility for ${opp.name}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-white">Eligibility — {opp.name}</h3>
          <p className="text-xs text-[#a1a1aa]">
            Checked against your saved profile and vault. Applyra never guesses missing information.
          </p>
        </div>
        <button
          onClick={onClose}
          aria-label="Close eligibility checker"
          className="rounded-lg border border-[#2c2942] px-2.5 py-1.5 text-sm text-[#a1a1aa] hover:text-white"
        >
          ✕
        </button>
      </div>
      {check.isPending && <p className="mt-4 text-sm text-[#a1a1aa]">Checking your profile…</p>}
      {check.error && <p className="mt-4 text-sm text-[#fca5a5]">{check.error.message}</p>}
      {check.data && (
        <div className="mt-4">
          <span
            className="rounded-full px-3 py-1 text-sm font-bold"
            style={{ color, background: `${color}1f`, border: `1px solid ${color}55` }}
          >
            {check.data.verdict}
          </span>
          <ul className="mt-4 space-y-2.5">
            {check.data.checks.map((c) => (
              <li key={c.label} className="flex gap-2.5 text-sm">
                <span aria-hidden>{c.ok ? "✅" : "⚠️"}</span>
                <span>
                  <strong className="text-white">{c.label}:</strong>{" "}
                  <span className="text-[#c9c6d8]">{c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ applications ------------------------------ */

function Applications({
  session,
  goWorkspace,
}: {
  session: Session;
  goWorkspace: (a: ApplicationRow) => void;
}) {
  const qc = useQueryClient();
  const appsQ = useQuery({ queryKey: ["apps"], queryFn: () => api.listApplications() });
  const [msg, setMsg] = useState("");
  const [confirming, setConfirming] = useState<ApplicationRow | null>(null);
  const [err, setError] = useState("");
  const authorize = useMutation({
    mutationFn: async (id: number) => await api.authorizeApplication(id),
    onSuccess: () => {
      setMsg("Authorized. Open the workspace to watch Applyra AI prepare this application.");
      qc.invalidateQueries({ queryKey: ["apps"] });
    },
    onError: (e) => setError(e.message),
  });
  const apps = appsQ.data?.applications ?? [];
  const active = apps.filter((a) => a.status !== "Cancelled");
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">Active Applications</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">
          Authorization is per application — authorizing one never authorizes
          another. Your workspace and screen are private to your account only.
        </p>
      </div>
      {msg && (
        <p className="rounded-xl border border-[#22c55e]/40 bg-[#22c55e]/10 px-4 py-3 text-sm text-[#86efac]">
          {msg}
        </p>
      )}
      {err && (
        <p role="alert" className="rounded-xl border border-[#ef4444]/40 bg-[#ef4444]/10 px-4 py-3 text-sm text-[#fca5a5]">
          {err}
        </p>
      )}
      {appsQ.isPending ? (
        <p className="text-sm text-[#a1a1aa]">Loading your applications…</p>
      ) : active.length === 0 ? (
        <div className={`${cardCls} anim-in py-10 text-center`}>
          <p className="text-4xl" aria-hidden>
            📭
          </p>
          <p className="mt-3 font-medium text-white">No applications yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[#a1a1aa]">
            Pick a scholarship and start — your first eligible application is free.
          </p>
        </div>
      ) : (
        <div className="stagger space-y-3">
          {active.map((a) => (
            <div key={a.id} className={`${cardCls} card-hover`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-white">{a.opportunityName}</h3>
                  <p className="text-xs text-[#a1a1aa]">
                    {a.country} · Started {fmtDate(a.createdAt)} ·{" "}
                    {a.usesFreeCredit ? "Free credit" : "$9.99 application"}
                  </p>
                </div>
                <span className="rounded-full bg-[#8b5cf6]/15 px-3 py-1 text-xs font-semibold text-[#c4b5fd]">
                  {a.status}
                </span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#11101a]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#8b5cf6] to-[#a78bfa] transition-all duration-700"
                  style={{ width: `${Math.round(((a.stage + 1) / STAGES.length) * 100)}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-[#6d6a80]">
                Stage {a.stage + 1} of {STAGES.length}: {STAGES[a.stage]}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {a.status === "Eligibility review" && (
                  <button onClick={() => setConfirming(a)} className={btnPrimary}>
                    Review &amp; authorize
                  </button>
                )}
                {["Queued", "Processing", "Awaiting student action"].includes(a.status) && (
                  <button onClick={() => goWorkspace(a)} className={btnPrimary}>
                    Open my private workspace →
                  </button>
                )}
                {a.status === "Payment required" && (
                  <span className="inline-flex items-center rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-3 py-2 text-xs font-medium text-[#fcd34d]">
                    Waiting for $9.99 payment verification — see Payments
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {confirming && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Authorize application">
          <div className="anim-in max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-[#2c2942] bg-[#171522] p-6">
            <h3 className="text-lg font-bold text-white">Authorize this application</h3>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-[#a1a1aa]">Opportunity</dt>
                <dd className="text-right font-medium text-white">{confirming.opportunityName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#a1a1aa]">Applyra service fee</dt>
                <dd className="font-medium text-white">
                  {confirming.usesFreeCredit ? "FREE (your free credit)" : "$9.99"}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#a1a1aa]">Email used</dt>
                <dd className="font-medium text-white">{session.student.email} (your verified email)</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#a1a1aa]">Data used</dt>
                <dd className="text-right font-medium text-white">Only your profile + your vault documents</dd>
              </div>
            </dl>
            <div className="mt-4 rounded-xl bg-[#11101a] p-3 text-xs leading-relaxed text-[#c9c6d8]">
              Permitted AI actions: open the official portal, fill permitted
              personal/academic fields, and upload your selected documents.
              Applyra will <strong>never</strong> bypass CAPTCHA, OTP or MFA,
              never sign legal declarations for you, and never submit without
              the portal&apos;s own confirmation. This authorization covers{" "}
              <strong>only this application</strong>.
            </div>
            <div className="mt-5 flex gap-2">
              <button
                onClick={() => {
                  authorize.mutate(confirming.id);
                  setConfirming(null);
                }}
                className={`${btnPrimary} flex-1`}
              >
                I authorize this application
              </button>
              <button onClick={() => setConfirming(null)} className={btnGhost}>
                Not now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Workspace({
  app,
  session,
  back,
}: {
  app: ApplicationRow;
  session: Session;
  back: () => void;
}) {
  const qc = useQueryClient();
  const appsQ = useQuery({ queryKey: ["apps"], queryFn: () => api.listApplications() });
  const docsQ = useQuery({ queryKey: ["docs"], queryFn: () => api.listDocuments() });
  const live = appsQ.data?.applications.find((a) => a.id === app.id) ?? app;
  const [aiState, setAiState] = useState("Idle");
  const [stopConfirm, setStopConfirm] = useState(false);
  const [msg, setMsg] = useState("");
  const advance = useMutation({
    mutationFn: async () => await api.advanceWorkspace(live.id),
    onMutate: () => setAiState("Working in your private workspace"),
    onSuccess: (r) => {
      setAiState(r.stage >= MAX_ADVANCE_STAGE ? "Waiting for Student" : "Completed step");
      qc.invalidateQueries({ queryKey: ["apps"] });
    },
    onError: (e) => {
      setAiState("Idle");
      setMsg(e.message);
    },
  });
  const stop = useMutation({
    mutationFn: async () => await api.stopAi(live.id),
    onSuccess: () => {
      setAiState("Stopped");
      qc.invalidateQueries({ queryKey: ["apps"] });
      back();
    },
    onError: (e) => setMsg(e.message),
  });
  const docs = docsQ.data?.documents ?? [];
  const opp = OPPORTUNITIES.find((o) => o.id === live.opportunityId);
  const required = opp?.requiredDocTypes ?? [];
  const waiting = live.stage >= MAX_ADVANCE_STAGE;
  return (
    <div className="space-y-4">
      <button onClick={back} className="text-sm text-[#a78bfa] hover:text-white">
        ← Back to applications
      </button>
      <div className="anim-in flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">{live.opportunityName}</h2>
          <p className="text-sm text-[#a1a1aa]">
            {live.country} · Status: <strong className="text-white">{live.status}</strong>
          </p>
        </div>
        <span className="rounded-full border border-[#22c55e]/30 bg-[#22c55e]/10 px-3 py-1.5 text-xs font-semibold text-[#4ade80]">
          🔒 Private screen — only you can see this
        </span>
      </div>
      {msg && (
        <p role="alert" className="rounded-xl border border-[#ef4444]/40 bg-[#ef4444]/10 px-4 py-3 text-sm text-[#fca5a5]">
          {msg}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-[240px_1fr_260px]">
        <aside className={`${cardCls} anim-in`}>
          <h3 className="text-sm font-semibold text-white">Application checklist</h3>
          <ul className="mt-3 space-y-2.5">
            {STAGES.map((s, i) => (
              <li key={s} className="flex items-center gap-2 text-[13px]">
                <span
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${
                    i < live.stage
                      ? "bg-[#22c55e] text-white"
                      : i === live.stage
                        ? "bg-[#8b5cf6] text-white ai-pulse"
                        : "bg-[#262335] text-[#6d6a80]"
                  }`}
                >
                  {i < live.stage ? "✓" : i + 1}
                </span>
                <span className={i <= live.stage ? "text-white" : "text-[#6d6a80]"}>
                  {s}
                  {i >= MAX_ADVANCE_STAGE && (
                    <span className="ml-1 text-[10px] text-[#6d6a80]">(you, on the portal)</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11px] leading-relaxed text-[#6d6a80]">
            Applyra AI advances stages 1–7 only. Stages 8–10 (Student
            confirmation, Submission, Confirmation verification) are completed
            by you personally on the official portal — Applyra never fakes a
            submission.
          </p>
          <h4 className="mt-5 text-xs font-semibold uppercase tracking-wide text-[#a1a1aa]">
            Required documents
          </h4>
          <ul className="mt-2 space-y-1.5 text-[13px]">
            {required.map((r) => {
              const has = docs.some((d) => d.docType === r);
              return (
                <li key={r} className="flex justify-between gap-2">
                  <span className="text-[#d6d3e8]">{r}</span>
                  <span>{has ? "✅" : "⚠️ missing"}</span>
                </li>
              );
            })}
          </ul>
        </aside>
        <section className="anim-in overflow-hidden rounded-2xl border border-[#2c2942] bg-[#0d0c16]" style={{ animationDelay: ".06s" }}>
          <div className="flex items-center gap-2 border-b border-[#262335] bg-[#171522] px-4 py-2.5">
            <span className="flex gap-1.5">
              <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#ef4444]/70" />
              <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#f59e0b]/70" />
              <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#22c55e]/70" />
            </span>
            <span className="ml-2 truncate rounded-md bg-[#11101a] px-2.5 py-1 text-xs text-[#a1a1aa]">
              Applyra secure workspace · isolated session for {session.student.email}
            </span>
          </div>
          <div className="relative p-6">
            <div className="pointer-events-none absolute right-6 top-6 h-28 w-28 rounded-full bg-[#8b5cf6]/15 blur-2xl" />
            <p className="text-xs font-semibold uppercase tracking-widest text-[#a78bfa]">
              Applyra AI · {aiState}
            </p>
            <h3 className="mt-2 text-xl font-bold text-white">
              {waiting ? "Waiting for you — your turn" : `Working on: ${STAGES[live.stage]}`}
            </h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[#a1a1aa]">
              {waiting
                ? "Applyra AI has prepared everything it is permitted to do with your authorized data and documents. The final steps — legal declarations, any CAPTCHA/OTP, and pressing submit on the official portal — must be done by you personally. Applyra never fakes a submission: this application will only show 'Submitted' when the official portal itself confirms it."
                : "This is your own isolated browser workspace. No other student can view this screen, your documents, or your progress. The AI only uses the data and documents you authorized for this one application."}
            </p>
            <div className="mt-5 h-2.5 overflow-hidden rounded-full bg-[#171522]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#8b5cf6] to-[#a78bfa] transition-all duration-700"
                style={{ width: `${Math.round(((live.stage + 1) / STAGES.length) * 100)}%` }}
              />
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              {!waiting && (
                <button onClick={() => advance.mutate()} disabled={advance.isPending} className={btnPrimary}>
                  {advance.isPending
                    ? "AI is working…"
                    : `Run next step — ${STAGES[Math.min(live.stage + 1, MAX_ADVANCE_STAGE)]}`}
                </button>
              )}
              <button
                onClick={() => setStopConfirm(true)}
                className="rounded-xl bg-[#ef4444] px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-[#ef4444]/30 transition hover:brightness-110 active:scale-[.98]"
              >
                🛑 STOP AI NOW
              </button>
            </div>
            {waiting && opp?.url && (
              <a href={opp.url} target="_blank" rel="noreferrer" className={`${btnPrimary} mt-2 inline-block`}>
                Continue on the official portal ↗
              </a>
            )}
          </div>
        </section>
        <aside className={`${cardCls} anim-in`} style={{ animationDelay: ".12s" }}>
          <h3 className="text-sm font-semibold text-white">AI activity</h3>
          <ul className="mt-3 space-y-2.5 text-[13px] text-[#c9c6d8]">
            <li>🟣 Session isolated for your account only</li>
            <li>📧 Portal email: {session.student.email}</li>
            <li>🗂️ Documents available: {docs.length} verified</li>
            <li>📍 Current stage: {STAGES[live.stage]}</li>
            <li>
              🤖 AI state: <span className="font-medium text-[#a78bfa]">{aiState}</span>{" "}
              <span className="blink inline-block h-2 w-2 rounded-full bg-[#8b5cf6] align-middle" />
            </li>
          </ul>
          <div className="mt-4 rounded-xl border border-[#f59e0b]/30 bg-[#f59e0b]/10 p-3 text-xs leading-relaxed text-[#fcd34d]">
            Applyra pauses for CAPTCHA, OTP or MFA and asks you — it never bypasses them.
          </div>
        </aside>
      </div>
      {stopConfirm && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Confirm stop AI">
          <div className="anim-in w-full max-w-sm rounded-3xl border border-[#ef4444]/40 bg-[#171522] p-6 text-center">
            <p className="text-4xl" aria-hidden>
              🛑
            </p>
            <h3 className="mt-2 font-bold text-white">Stop the AI now?</h3>
            <p className="mt-1 text-sm text-[#a1a1aa]">
              All AI work on this application stops immediately and the private
              session closes. The application will be marked Cancelled.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => stop.mutate()}
                disabled={stop.isPending}
                className="flex-1 rounded-xl bg-[#ef4444] px-4 py-2.5 text-sm font-bold text-white"
              >
                Yes, STOP AI NOW
              </button>
              <button onClick={() => setStopConfirm(false)} className={`${btnGhost} flex-1`}>
                Keep working
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* --------------------------- payments / misc --------------------------- */

type CheckoutState = {
  checkoutReady: boolean;
  txnRef: string;
  amountPkr: string;
  message: string;
  redirectUrl: string;
};

function Payments() {
  const qc = useQueryClient();
  const paysQ = useQuery({ queryKey: ["payments"], queryFn: () => api.listPayments() });
  const cfgQ = useQuery({ queryKey: ["paycfg"], queryFn: () => api.getPaymentConfig() });
  const pays = paysQ.data?.payments ?? [];
  const cfg = cfgQ.data;
  const [checkout, setCheckout] = useState<CheckoutState | null>(null);
  const [notice, setNotice] = useState("");
  const [receiptId, setReceiptId] = useState<number | null>(null);
  const start = useMutation({
    mutationFn: async (paymentId: number) => await api.startJazzCashCheckout(paymentId),
    onSuccess: (r) => {
      setCheckout({ ...r });
      setNotice(r.message);
      qc.invalidateQueries({ queryKey: ["payments"] });
    },
    onError: (e) => setNotice(e.message),
  });
  const verify = useMutation({
    mutationFn: async (paymentId: number) =>
      await api.verifyJazzCashReturn(paymentId, "returned-from-checkout"),
    onSuccess: (r) => {
      setNotice(r.message);
      qc.invalidateQueries({ queryKey: ["payments"] });
      qc.invalidateQueries({ queryKey: ["apps"] });
      qc.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (e) => setNotice(e.message),
  });
  const cancel = useMutation({
    mutationFn: async (paymentId: number) => await api.cancelJazzCashPayment(paymentId),
    onSuccess: () => {
      setNotice(
        "Payment attempt cancelled. You can start a new JazzCash checkout any time — the same payment record is reused.",
      );
      setCheckout(null);
      qc.invalidateQueries({ queryKey: ["payments"] });
    },
    onError: (e) => setNotice(e.message),
  });
  const statusCls = (st: string) =>
    st === "Verified"
      ? "bg-[#22c55e]/15 text-[#4ade80]"
      : st === "Failed" || st === "Cancelled" || st === "Refunded"
        ? "bg-[#ef4444]/15 text-[#fca5a5]"
        : "bg-[#f59e0b]/15 text-[#fcd34d]";
  const receipt = pays.find((p) => p.id === receiptId);
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">Payments</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">
          First eligible application is <strong className="text-white">FREE</strong> — once per
          verified identity. Every additional application is{" "}
          <strong className="text-white">${FEE_USD}</strong>, payable in PKR via JazzCash.
          Retrying an application never charges twice.
        </p>
      </div>
      <div className={`${cardCls} anim-in flex items-center justify-between gap-4`}>
        <div>
          <p className="text-sm text-[#a1a1aa]">Free application credit</p>
          <p className="mt-1 text-xl font-bold text-white">
            {paysQ.data?.freeCreditAvailable ? "Available 🎁" : "Used"}
          </p>
        </div>
        <span className="text-4xl" aria-hidden>
          🎟️
        </span>
      </div>

      <div className={`${cardCls} anim-in border-[#8b5cf6]/30`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-white">💳 Pay with JazzCash</h3>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-[#a1a1aa]">
              Pay on JazzCash&apos;s official secure hosted checkout with an approved Visa or
              Mastercard debit/credit card, or your JazzCash Wallet if it is enabled on
              Applyra&apos;s merchant account. Applyra never collects or stores your card
              details — you enter them only on JazzCash&apos;s own page.
            </p>
          </div>
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              cfg?.liveEnabled
                ? "bg-[#22c55e]/15 text-[#4ade80]"
                : "bg-[#f59e0b]/15 text-[#fcd34d]"
            }`}
          >
            {cfg?.liveEnabled ? "Live payments ON" : cfg?.configured ? "Sandbox mode" : "Live payments DISABLED"}
          </span>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl bg-[#11101a] p-3">
            <dt className="text-xs text-[#a1a1aa]">Application fee (USD)</dt>
            <dd className="mt-0.5 text-lg font-bold text-white">${FEE_USD}</dd>
          </div>
          <div className="rounded-xl bg-[#11101a] p-3">
            <dt className="text-xs text-[#a1a1aa]">You pay (PKR, exact)</dt>
            <dd className="mt-0.5 text-lg font-bold text-white">
              {cfg?.feePkr
                ? `Rs ${Number(cfg.feePkr).toLocaleString("en-PK")}`
                : cfgQ.isPending
                  ? "…"
                  : `Rs ${FEE_PKR_DISPLAY} (not configured yet)`}
            </dd>
          </div>
          <div className="rounded-xl bg-[#11101a] p-3">
            <dt className="text-xs text-[#a1a1aa]">Gateway mode</dt>
            <dd className="mt-0.5 text-lg font-bold capitalize text-white">{cfg?.mode ?? "…"}</dd>
          </div>
        </dl>
        {!cfg?.configured && (
          <p className="mt-3 rounded-xl border border-[#f59e0b]/30 bg-[#f59e0b]/10 p-3 text-xs leading-relaxed text-[#fde68a]">
            JazzCash checkout is not active yet. Live payments stay disabled until JazzCash
            approves Applyra&apos;s E-Commerce Gateway and issues production merchant
            credentials (Merchant ID, password and integrity salt), which are then configured
            on Applyra&apos;s server only — never in this page. Starting a checkout below saves
            your unique transaction reference, but no money can be taken until the gateway is
            configured.
          </p>
        )}
        {cfg?.configured && !cfg.liveEnabled && (
          <p className="mt-3 rounded-xl border border-[#8b5cf6]/30 bg-[#8b5cf6]/10 p-3 text-xs leading-relaxed text-[#d6d3e8]">
            Sandbox mode is on: checkouts go to the JazzCash sandbox and no real money moves.
            Switch the server configuration to live only after JazzCash issues production
            credentials.
          </p>
        )}
        <p className="mt-3 text-xs leading-relaxed text-[#6d6a80]">
          A payment only unlocks your application after Applyra&apos;s server confirms it
          directly with JazzCash and the amount, currency (PKR) and transaction reference all
          match. Returning from the checkout page alone never marks a payment as paid.
        </p>
        {notice && (
          <p className="mt-3 rounded-xl bg-[#11101a] p-3 text-sm text-[#d6d3e8]" role="status">
            {notice}
          </p>
        )}
        {checkout?.checkoutReady && checkout.redirectUrl && (
          <p className="mt-3 text-sm text-[#a1a1aa]">
            Transaction <strong className="text-white">{checkout.txnRef}</strong> was initiated
            on Applyra&apos;s server.{" "}
            <a href={checkout.redirectUrl} className="font-semibold text-[#c4b5fd] underline">
              Continue to JazzCash secure checkout →
            </a>
          </p>
        )}
      </div>

      <div className={`${cardCls} anim-in`}>
        <h3 className="font-semibold text-white">Payment history</h3>
        {pays.length === 0 ? (
          <p className="mt-3 text-sm text-[#a1a1aa]">
            No payments yet. A $9.99 charge is only recorded when you start an application after
            your free one.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[#262335]">
            {pays.map((p) => (
              <li key={p.id} className="py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-white">
                      Applyra service fee — application #{p.applicationId}
                    </p>
                    <p className="text-xs text-[#6d6a80]">
                      {fmtDate(p.createdAt)} · recorded once, retry-safe
                      {p.provider === "jazzcash" ? " · via JazzCash" : ""}
                    </p>
                    {p.txnRef && (
                      <p className="mt-0.5 text-xs text-[#a1a1aa]">
                        Transaction ID: <span className="font-mono text-[#d6d3e8]">{p.txnRef}</span>
                        {p.amountPkr && <> · Rs {Number(p.amountPkr).toLocaleString("en-PK")}</>}
                        {p.gatewayStatus && <> · {p.gatewayStatus}</>}
                      </p>
                    )}
                  </div>
                  <span className="text-sm font-bold text-white">${p.amount}</span>
                  <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusCls(p.status)}`}>
                    {p.status}
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {(p.status === "Payment required" || p.status === "Failed" || p.status === "Cancelled") && (
                    <button onClick={() => start.mutate(p.id)} disabled={start.isPending} className={btnPrimary}>
                      {p.status === "Payment required" ? "Pay with JazzCash" : "Retry payment with JazzCash"}
                    </button>
                  )}
                  {p.status === "Pending" && (
                    <>
                      <button onClick={() => verify.mutate(p.id)} disabled={verify.isPending} className={btnPrimary}>
                        {verify.isPending ? "Checking with JazzCash…" : "Verify payment status"}
                      </button>
                      <button onClick={() => cancel.mutate(p.id)} disabled={cancel.isPending} className={btnGhost}>
                        Cancel payment attempt
                      </button>
                    </>
                  )}
                  {p.status === "Verified" && (
                    <button
                      onClick={() => setReceiptId(receiptId === p.id ? null : p.id)}
                      className={btnGhost}
                      aria-expanded={receiptId === p.id}
                    >
                      {receiptId === p.id ? "Hide receipt" : "View receipt"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs leading-relaxed text-[#6d6a80]">
          Payments stay unpaid until JazzCash confirms them to Applyra&apos;s server — Applyra
          never marks a payment as paid from a browser redirect alone. University application
          fees are charged by institutions separately and are never mixed with this fee.
        </p>
      </div>

      {receipt && receipt.status === "Verified" && (
        <div className={`${cardCls} anim-in`} aria-label="Payment receipt">
          <h3 className="font-semibold text-white">🧾 Payment receipt</h3>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-[#a1a1aa]">Paid to</dt>
              <dd className="font-medium text-white">Applyra (via JazzCash)</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[#a1a1aa]">Application</dt>
              <dd className="font-medium text-white">#{receipt.applicationId}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[#a1a1aa]">Transaction ID</dt>
              <dd className="font-mono text-[13px] text-white">{receipt.txnRef || "—"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[#a1a1aa]">Amount</dt>
              <dd className="font-medium text-white">
                ${receipt.amount}
                {receipt.amountPkr && <> · Rs {Number(receipt.amountPkr).toLocaleString("en-PK")}</>}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[#a1a1aa]">Status</dt>
              <dd className="font-medium text-[#4ade80]">Verified — {receipt.gatewayStatus || "confirmed"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[#a1a1aa]">Date</dt>
              <dd className="font-medium text-white">{fmtDate(receipt.createdAt)}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-[#6d6a80]">
            Keep this transaction ID for any payment query. Settlement to Applyra&apos;s merchant
            account follows the JazzCash Business merchant agreement.
          </p>
        </div>
      )}
    </div>
  );
}

function History() {
  const appsQ = useQuery({ queryKey: ["apps"], queryFn: () => api.listApplications() });
  const apps = appsQ.data?.applications ?? [];
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">Application History</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">
          Every application in your account, with its real status. &quot;Submitted&quot; only ever
          appears when an official portal confirms it.
        </p>
      </div>
      <div className={`${cardCls} anim-in`}>
        {apps.length === 0 ? (
          <p className="text-sm text-[#a1a1aa]">No applications yet.</p>
        ) : (
          <ul className="divide-y divide-[#262335]">
            {apps.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                <div>
                  <p className="font-medium text-white">{a.opportunityName}</p>
                  <p className="text-xs text-[#6d6a80]">
                    {a.country} · {fmtDate(a.createdAt)} · Stage {a.stage + 1}/10 — {STAGES[a.stage]}
                  </p>
                </div>
                <span className="rounded-full bg-[#8b5cf6]/15 px-3 py-1 text-xs font-semibold text-[#c4b5fd]">
                  {a.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Notifications() {
  const nQ = useQuery({ queryKey: ["notifs"], queryFn: () => api.listNotifications() });
  const items = nQ.data?.notifications ?? [];
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">Notifications</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">Only about your own account, documents and applications.</p>
      </div>
      <div className={`${cardCls} anim-in`}>
        {items.length === 0 ? (
          <p className="text-sm text-[#a1a1aa]">No notifications yet.</p>
        ) : (
          <ul className="divide-y divide-[#262335]">
            {items.map((n) => (
              <li key={n.id} className="py-3.5">
                <p className="text-sm font-medium text-white">🔔 {n.title}</p>
                <p className="mt-0.5 text-sm text-[#a1a1aa]">{n.body}</p>
                <p className="mt-0.5 text-xs text-[#6d6a80]">{fmtDate(n.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Security({
  session,
  onLogout,
}: {
  session: Session;
  onLogout: () => void;
}) {
  const [exported, setExported] = useState("");
  const exp = useMutation({
    mutationFn: async () => await api.exportData(),
    onSuccess: (r) => setExported(r.json),
    onError: (e) => setExported(e.message),
  });
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">Security &amp; Privacy</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">How your account is protected — and what you control.</p>
      </div>
      <div className="stagger grid gap-4 md:grid-cols-2">
        {[
          ["👤", "One identity, one account", "Each student has their own account and their data is saved only there. A second account with the same passport, CNIC, identity documents or the same uploaded file is blocked directly — no free credit — and flagged for Super Admin review."],
          ["🖥️", "Isolated screen & session", "Every student gets a separate AI workspace and live screen. Another student can never see your profile, documents, applications or screen — there is no shared view."],
          ["📧", "Verified email rule", `Applications always use your verified Applyra email (${session.student.email}). If a portal demands a different email, the application is blocked until the email is properly changed — never silently swapped.`],
          ["🛑", "STOP AI NOW", "Every workspace has an emergency stop that halts the AI instantly and closes your private session."],
        ].map(([i, t, b]) => (
          <div key={t} className={`${cardCls} card-hover`}>
            <p className="text-2xl" aria-hidden>
              {i}
            </p>
            <h3 className="mt-2 font-semibold text-white">{t}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#a1a1aa]">{b}</p>
          </div>
        ))}
      </div>
      <div className={`${cardCls} anim-in`}>
        <h3 className="font-semibold text-white">Your data export</h3>
        <p className="mt-1 text-sm text-[#a1a1aa]">
          Download everything Applyra holds for your account — profile, document index,
          applications and payments.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={() => exp.mutate()} disabled={exp.isPending} className={btnPrimary}>
            {exp.isPending ? "Preparing…" : "Export my data"}
          </button>
          <button onClick={onLogout} className={btnGhost}>
            Sign out of this device
          </button>
        </div>
        {exported && (
          <pre className="mt-3 max-h-64 overflow-auto rounded-xl bg-[#0d0c16] p-3 text-[11px] leading-relaxed text-[#c9c6d8]">
            {exported}
          </pre>
        )}
      </div>
    </div>
  );
}

function Support() {
  const qc = useQueryClient();
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [msg, setMsg] = useState("");
  const ticketsQ = useQuery({ queryKey: ["tickets"], queryFn: () => api.listTickets() });
  const create = useMutation({
    mutationFn: async () => await api.createTicket({ subject, message }),
    onSuccess: () => {
      setMsg("Ticket saved to your account. The Applyra team will reply here.");
      setSubject("");
      setMessage("");
      qc.invalidateQueries({ queryKey: ["tickets"] });
    },
    onError: (e) => setMsg(e.message),
  });
  const faqs: [string, string][] = [
    ["Can another student see my screen or documents?", "No. Every student has a separate account, vault, workspace and live screen. There is no way for one student to view another student's information."],
    ["What happens if someone creates a second account with my documents?", "That second account is blocked directly, receives no free credit, and is flagged for Super Admin review. Your original verified account is not affected."],
    ["Is my first application really free?", "Yes — one eligible application is free per verified identity. After that, each application is $9.99. Retrying the same application never charges again."],
    ["Will Applyra submit without asking me?", "Never. Each application needs your explicit authorization, and legal declarations, CAPTCHA/OTP and the final submit on the official portal are always yours to complete."],
  ];
  const [openFaq, setOpenFaq] = useState(0);
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">Support Center</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">Tickets are saved to your account.</p>
      </div>
      <div className={`${cardCls} anim-in`}>
        <h3 className="font-semibold text-white">Open a ticket</h3>
        <div className="mt-3 space-y-3">
          <div>
            <label htmlFor="tk-sub" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Subject
            </label>
            <input
              id="tk-sub"
              className={inputCls}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. My transcript was rejected"
            />
          </div>
          <div>
            <label htmlFor="tk-msg" className="mb-1.5 block text-xs font-medium text-[#c9c6d8]">
              Message
            </label>
            <textarea
              id="tk-msg"
              className={inputCls}
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe your issue…"
            />
          </div>
          {msg && <p className="text-sm text-[#86efac]">{msg}</p>}
          <button
            onClick={() => {
              if (subject.trim().length < 3 || message.trim().length < 5) {
                setMsg("Please add a subject and a short message.");
                return;
              }
              create.mutate();
            }}
            disabled={create.isPending}
            className={btnPrimary}
          >
            {create.isPending ? "Saving…" : "Send ticket"}
          </button>
        </div>
        {(ticketsQ.data?.tickets.length ?? 0) > 0 && (
          <ul className="mt-4 divide-y divide-[#262335]">
            {ticketsQ.data?.tickets.map((t) => (
              <li key={t.id} className="py-3">
                <p className="text-sm font-medium text-white">
                  {t.subject}{" "}
                  <span className="ml-2 rounded-full bg-[#8b5cf6]/15 px-2 py-0.5 text-[11px] text-[#c4b5fd]">
                    {t.status}
                  </span>
                </p>
                <p className="text-sm text-[#a1a1aa]">{t.message}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={`${cardCls} anim-in`}>
        <h3 className="font-semibold text-white">Frequently asked questions</h3>
        <div className="mt-2 divide-y divide-[#262335]">
          {faqs.map(([q, a], i) => (
            <div key={q}>
              <button
                onClick={() => setOpenFaq(openFaq === i ? -1 : i)}
                aria-expanded={openFaq === i}
                className="flex w-full items-center justify-between gap-3 py-3.5 text-left text-sm font-medium text-white"
              >
                {q}
                <span aria-hidden>{openFaq === i ? "−" : "+"}</span>
              </button>
              {openFaq === i && <p className="anim-in pb-3.5 text-sm leading-relaxed text-[#a1a1aa]">{a}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Admin() {
  const qc = useQueryClient();
  const adminQ = useQuery({ queryKey: ["admin"], queryFn: () => api.adminOverview() });
  const [note, setNote] = useState("");
  const alertMsg = (m: string) => setNote(m);
  const verify = useMutation({
    mutationFn: async (id: number) => await api.adminVerifyPayment(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
    onError: (e) => alertMsg(e.message),
  });
  const refund = useMutation({
    mutationFn: async (id: number) => await api.adminRefundPayment(id),
    onSuccess: () => {
      setNote("Payment refunded and the application returned to 'Payment required'.");
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => alertMsg(e.message),
  });
  const [settleForm, setSettleForm] = useState<Record<number, { fee: string; net: string }>>({});
  const settle = useMutation({
    mutationFn: async (v: { id: number; fee: string; net: string }) =>
      await api.adminRecordSettlement({
        paymentId: v.id,
        gatewayFeePkr: v.fee,
        netSettlementPkr: v.net,
        settlementStatus: "Settled",
      }),
    onSuccess: () => {
      setNote("Settlement recorded from the JazzCash settlement report.");
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => alertMsg(e.message),
  });
  const resolve = useMutation({
    mutationFn: async (v: { id: number; unblock: boolean }) =>
      await api.adminResolveCase({ caseId: v.id, unblock: v.unblock }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
    onError: (e) => alertMsg(e.message),
  });
  const googleReportQ = useQuery({
    queryKey: ["google-report"],
    queryFn: () => api.googleAuthReport(),
  });
  const supabaseReportQ = useQuery({
    queryKey: ["supabase-report"],
    queryFn: () => api.supabaseReport(),
  });
  if (adminQ.isPending) return <p className="text-sm text-[#a1a1aa]">Loading admin…</p>;
  if (adminQ.error) return <p className="text-sm text-[#fca5a5]">{adminQ.error.message}</p>;
  const d = adminQ.data;
  if (!d) return null;
  return (
    <div className="space-y-4">
      <div className="anim-in">
        <h2 className="text-2xl font-bold text-white">Super Admin</h2>
        <p className="mt-1 text-sm text-[#a1a1aa]">
          Platform owner view. Student document contents are never shown here — only account,
          duplicate and payment metadata.
        </p>
      </div>
      {note && <p className="text-sm text-[#fca5a5]">{note}</p>}
      <div className="stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total students" value={d.students.length} sub="Registered accounts" icon="👥" />
        <StatCard
          label="Blocked accounts"
          value={d.students.filter((s) => s.status === "blocked").length}
          sub="Duplicate identity rule"
          icon="🚫"
        />
        <StatCard label="Duplicate cases" value={d.cases.length} sub="Flagged for review" icon="🪪" />
        <StatCard
          label="Payments pending"
          value={d.payments.filter((p) => p.status === "Payment required").length}
          sub="$9.99 verifications"
          icon="💳"
        />
      </div>
      {googleReportQ.data &&
        (() => {
          const r = googleReportQ.data;
          const chip = (st: string) =>
            st === "Passed"
              ? "bg-[#22c55e]/15 text-[#4ade80]"
              : st === "Failed"
                ? "bg-[#ef4444]/15 text-[#f87171]"
                : st === "Enforced by design"
                  ? "bg-[#8b5cf6]/15 text-[#c4b5fd]"
                  : "bg-[#f59e0b]/15 text-[#fcd34d]";
          return (
            <div className={`${cardCls} anim-in`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-white">
                  Google Authentication — configuration &amp; test report
                </h3>
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    r.configured ? "bg-[#f59e0b]/15 text-[#fcd34d]" : "bg-[#ef4444]/15 text-[#f87171]"
                  }`}
                >
                  {r.status}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#6d6a80]">
                Checked {fmtDate(r.checkedAt)}. Google Login is never marked ACTIVE from this page
                — only after real OAuth credentials are configured AND a real browser sign-in
                succeeds.
              </p>
              <ul className="mt-3 space-y-2.5">
                {r.tests.map((t) => (
                  <li key={t.id} className="rounded-xl bg-[#11101a] p-3.5">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-white">
                      {t.id}. {t.name}
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${chip(t.status)}`}>
                        {t.status}
                      </span>
                    </p>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#a1a1aa]">{t.detail}</p>
                  </li>
                ))}
              </ul>
              <h4 className="mt-4 text-sm font-semibold text-white">Activation steps</h4>
              <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-[#a1a1aa]">
                {r.activationSteps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
          );
        })()}
      {supabaseReportQ.data &&
        (() => {
          const r = supabaseReportQ.data;
          return (
            <div className={`${cardCls} anim-in`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-white">Production backend — Supabase status</h3>
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    r.connected ? "bg-[#22c55e]/15 text-[#4ade80]" : "bg-[#f59e0b]/15 text-[#fcd34d]"
                  }`}
                >
                  {r.status}
                </span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-[#a1a1aa]">{r.detail}</p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[
                  ["Project URL (SUPABASE_URL)", r.urlConfigured],
                  ["Anon key (SUPABASE_ANON_KEY)", r.anonKeyConfigured],
                  ["Service-role key (server only)", r.serviceKeyConfigured],
                ].map(([label, ok]) => (
                  <p key={label as string} className="rounded-xl bg-[#11101a] px-3 py-2.5 text-xs text-[#d6d3e8]">
                    {ok ? "✅" : "⚠️"} {label}: <strong>{ok ? "set" : "not set"}</strong>
                  </p>
                ))}
              </div>
              <h4 className="mt-4 text-sm font-semibold text-white">
                Migration files shipped in this repo (reproducible schema)
              </h4>
              <ul className="mt-1.5 space-y-1">
                {r.migrationFiles.map((f) => (
                  <li key={f} className="font-mono text-xs text-[#a1a1aa]">
                    📄 {f}
                  </li>
                ))}
              </ul>
              <h4 className="mt-4 text-sm font-semibold text-white">Remaining configuration steps</h4>
              <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-[#a1a1aa]">
                {r.remainingSteps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
          );
        })()}
      <div className={`${cardCls} anim-in`}>
        <h3 className="font-semibold text-white">Duplicate identity cases</h3>
        {d.cases.length === 0 ? (
          <p className="mt-2 text-sm text-[#a1a1aa]">
            No duplicate cases. When a second account saves the same passport/CNIC or uploads the
            same file, it is blocked and appears here.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {d.cases.map((c) => (
              <li key={c.id} className="rounded-xl bg-[#11101a] p-3.5">
                <p className="text-sm font-medium text-white">
                  {c.matchType} — account #{c.blockedStudentId} blocked (matches account #
                  {c.existingStudentId})
                </p>
                <p className="mt-1 text-[13px] text-[#a1a1aa]">{c.reason}</p>
                <p className="mt-1 text-xs text-[#6d6a80]">
                  {fmtDate(c.createdAt)} · {c.status}
                </p>
                {c.status === "Manual review required" && (
                  <div className="mt-2.5 flex gap-2">
                    <button onClick={() => resolve.mutate({ id: c.id, unblock: true })} className={btnGhost}>
                      Restore account + credit
                    </button>
                    <button
                      onClick={() => resolve.mutate({ id: c.id, unblock: false })}
                      className="rounded-xl border border-[#ef4444]/50 px-4 py-2.5 text-sm font-medium text-[#fca5a5] hover:bg-[#ef4444]/10"
                    >
                      Uphold block
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={`${cardCls} anim-in`}>
        <h3 className="font-semibold text-white">Students</h3>
        <ul className="mt-2 divide-y divide-[#262335]">
          {d.students.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <span className="text-white">
                {s.fullName} <span className="text-[#a1a1aa]">· {s.email}</span>
              </span>
              <span className="flex gap-1.5">
                <span className="rounded-full bg-[#11101a] px-2 py-0.5 text-[11px] text-[#a1a1aa]">{s.role}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    s.status === "blocked" ? "bg-[#ef4444]/15 text-[#f87171]" : "bg-[#22c55e]/15 text-[#4ade80]"
                  }`}
                >
                  {s.status}
                </span>
                <span className="rounded-full bg-[#11101a] px-2 py-0.5 text-[11px] text-[#a1a1aa]">
                  {s.freeCreditUsed ? "credit used" : "credit available"}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      {(() => {
        const verified = d.payments.filter((p) => p.status === "Verified");
        const gross = verified.reduce((a, p) => a + (parseFloat(p.amountPkr) || 0), 0);
        const fees = verified.reduce((a, p) => a + (parseFloat(p.gatewayFeePkr) || 0), 0);
        const net = verified.reduce((a, p) => a + (parseFloat(p.netSettlementPkr) || 0), 0);
        const fmtPkr = (n: number) => `Rs ${n.toLocaleString("en-PK")}`;
        return (
          <>
            <div className="stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                ["Total collected", fmtPkr(gross), "Verified JazzCash payments, gross"],
                [
                  "Successful / failed",
                  `${verified.length} / ${d.payments.filter((p) => p.status === "Failed").length}`,
                  `${d.payments.filter((p) => p.status === "Cancelled").length} cancelled · ${
                    d.payments.filter((p) => p.status === "Pending").length
                  } pending`,
                ],
                ["Gateway fees", fmtPkr(fees), "From JazzCash settlement reports"],
                ["Net settlement", fmtPkr(net), "Settled to the merchant agreement account"],
              ].map(([l, v, s]) => (
                <div key={l} className={`${cardCls} card-hover`}>
                  <p className="text-xs font-medium uppercase tracking-wide text-[#a1a1aa]">{l}</p>
                  <p className="mt-2 text-2xl font-bold text-white">{v}</p>
                  <p className="mt-1 text-xs text-[#a1a1aa]">{s}</p>
                </div>
              ))}
            </div>
            <div className={`${cardCls} anim-in`}>
              <h3 className="font-semibold text-white">JazzCash payments, settlement &amp; refunds</h3>
              <p className="mt-1 text-xs leading-relaxed text-[#6d6a80]">
                Settlement goes to the bank account named in your JazzCash Business merchant
                agreement — Applyra never assumes it lands in a JazzCash wallet. Record the
                gateway fee and net settlement from each JazzCash settlement report; totals above
                update from those real figures.
              </p>
              {d.payments.length === 0 ? (
                <p className="mt-2 text-sm text-[#a1a1aa]">No payments recorded yet.</p>
              ) : (
                <ul className="mt-2 divide-y divide-[#262335]">
                  {d.payments.map((p) => {
                    const sf = settleForm[p.id] ?? { fee: p.gatewayFeePkr, net: p.netSettlementPkr };
                    return (
                      <li key={p.id} className="py-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[#d6d3e8]">
                            Student #{p.studentId} · application #{p.applicationId} · ${p.amount}
                            {p.amountPkr && <> · Rs {Number(p.amountPkr).toLocaleString("en-PK")}</>}
                            {p.txnRef && (
                              <>
                                {" "}
                                · <span className="font-mono text-xs">{p.txnRef}</span>
                              </>
                            )}
                          </span>
                          <span className="flex items-center gap-2">
                            <span className="text-[#a1a1aa]">
                              {p.status} · settlement: {p.settlementStatus}
                            </span>
                            {p.status === "Payment required" && (
                              <button onClick={() => verify.mutate(p.id)} className={btnGhost}>
                                Verify manually
                              </button>
                            )}
                            {p.status === "Verified" && (
                              <button
                                onClick={() => refund.mutate(p.id)}
                                className="rounded-xl border border-[#ef4444]/50 px-4 py-2.5 text-sm font-medium text-[#fca5a5] hover:bg-[#ef4444]/10"
                              >
                                Refund
                              </button>
                            )}
                          </span>
                        </div>
                        {p.status === "Verified" && (
                          <div className="mt-2 flex flex-wrap items-end gap-2">
                            <label className="text-xs text-[#a1a1aa]">
                              Gateway fee (PKR)
                              <input
                                aria-label={`Gateway fee in PKR for payment ${p.id}`}
                                className={`${inputCls} mt-1 w-32`}
                                inputMode="decimal"
                                value={sf.fee}
                                onChange={(e) =>
                                  setSettleForm({
                                    ...settleForm,
                                    [p.id]: { ...sf, fee: e.target.value },
                                  })
                                }
                                placeholder="e.g. 85"
                              />
                            </label>
                            <label className="text-xs text-[#a1a1aa]">
                              Net settlement (PKR)
                              <input
                                aria-label={`Net settlement in PKR for payment ${p.id}`}
                                className={`${inputCls} mt-1 w-36`}
                                inputMode="decimal"
                                value={sf.net}
                                onChange={(e) =>
                                  setSettleForm({
                                    ...settleForm,
                                    [p.id]: { ...sf, net: e.target.value },
                                  })
                                }
                                placeholder="e.g. 2715"
                              />
                            </label>
                            <button
                              onClick={() => settle.mutate({ id: p.id, fee: sf.fee, net: sf.net })}
                              disabled={settle.isPending}
                              className={btnGhost}
                            >
                              Record settlement
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              <h4 className="mt-4 text-sm font-semibold text-white">Settlement history</h4>
              {verified.length === 0 ? (
                <p className="mt-1.5 text-sm text-[#a1a1aa]">No verified payments yet, so no settlements.</p>
              ) : (
                <ul className="mt-1.5 space-y-1.5">
                  {verified.map((p) => (
                    <li key={p.id} className="text-sm text-[#a1a1aa]">
                      📥 {p.txnRef || `Payment #${p.id}`} — gross{" "}
                      {p.amountPkr ? `Rs ${Number(p.amountPkr).toLocaleString("en-PK")}` : "—"} · fee{" "}
                      {p.gatewayFeePkr
                        ? `Rs ${Number(p.gatewayFeePkr).toLocaleString("en-PK")}`
                        : "not recorded"}{" "}
                      · net{" "}
                      {p.netSettlementPkr
                        ? `Rs ${Number(p.netSettlementPkr).toLocaleString("en-PK")}`
                        : "not recorded"}{" "}
                      · {p.settlementStatus}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        );
      })()}
      <div className={`${cardCls} anim-in`}>
        <h3 className="font-semibold text-white">Support tickets</h3>
        {d.tickets.length === 0 ? (
          <p className="mt-2 text-sm text-[#a1a1aa]">No support tickets yet.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {d.tickets.map((t) => (
              <li key={t.id} className="text-sm text-[#a1a1aa]">
                🎫 Student #{t.studentId}: {t.subject} — {t.status}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- AI assistant ------------------------------- */

function AiAssistant({ session }: { session: Session }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState("Idle");
  const [input, setInput] = useState("");
  const [msgs, setMsgs] = useState<{ from: "ai" | "me"; text: string }[]>([
    {
      from: "ai",
      text: `Assalam-o-Alaikum ${session.student.fullName.split(" ")[0]}! I'm Applyra AI. I only work with your own profile and documents — ask me what to upload, or pick a shortcut below.`,
    },
  ]);
  const reply = (q: string): string => {
    const t = q.toLowerCase();
    if (t.includes("document") || t.includes("upload") || t.includes("vault"))
      return `You currently have ${session.counts.documents} document(s) in your private vault, ${session.counts.verifiedDocuments} verified. For most scholarships, start with: Passport, University transcripts and your CV. Upload them once in the Document Vault — I reuse them for every application.`;
    if (t.includes("free") || t.includes("price") || t.includes("cost") || t.includes("9.99"))
      return session.student.freeCreditAvailable
        ? "Your first eligible application is still FREE — the credit is unused on your account. After that, each application is $9.99, charged once per application."
        : "Your free application credit has been used. Each further application is $9.99 — recorded once in Payments, and retrying never charges twice.";
    if (t.includes("duplicate") || t.includes("block"))
      return "Applyra's rule: one identity, one account. If a second account saves the same passport/CNIC or uploads the same file, that account is blocked directly, gets no free credit, and is flagged for Super Admin review. Your verified account stays safe.";
    if (t.includes("screen") || t.includes("private") || t.includes("see"))
      return "Your workspace screen is fully private and isolated to your account. No other student can see your screen, profile, documents or progress — ever.";
    if (t.includes("scholarship") || t.includes("find") || t.includes("apply"))
      return "Open Find Scholarships to see Chevening, Erasmus Mundus, DAAD and Fulbright (USEFP) with official links. Use 'Check eligibility' on any card — I compare it against your real profile and vault and explain every result.";
    if (t.includes("stop"))
      return "Every workspace has a red STOP AI NOW button. Pressing it halts me instantly and closes your private session.";
    return "I can help with your documents, eligibility, pricing ($9.99 after your free application), privacy, or starting an application. Everything I use comes only from your own account — I never invent qualifications or details.";
  };
  const send = (text: string) => {
    const q = text.trim();
    if (!q) return;
    setMsgs((m) => [...m, { from: "me", text: q }]);
    setInput("");
    setState("Thinking");
    setTimeout(() => setState("Processing Documents"), 550);
    setTimeout(() => {
      setMsgs((m) => [...m, { from: "ai", text: reply(q) }]);
      setState("Completed");
      setTimeout(() => setState("Idle"), 1600);
    }, 1250);
  };
  return (
    <>
      <button
        onClick={() => setOpen(!open)}
        aria-label="Open Applyra AI assistant"
        className="ai-pulse fixed bottom-20 right-4 z-40 grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-[#8b5cf6] to-[#5b21b6] text-2xl shadow-2xl shadow-[#8b5cf6]/40 lg:bottom-6"
      >
        🤖
      </button>
      {open && (
        <div
          className="anim-in fixed bottom-36 right-4 z-40 flex max-h-[70vh] w-[min(92vw,380px)] flex-col overflow-hidden rounded-3xl border border-[#2c2942] bg-[#171522] shadow-2xl shadow-black/60 lg:bottom-24"
          role="dialog"
          aria-label="Applyra AI assistant"
        >
          <div className="flex items-center gap-3 border-b border-[#262335] px-4 py-3">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-[#8b5cf6] to-[#5b21b6] text-lg">
              🤖
            </span>
            <div>
              <p className="text-sm font-semibold text-white">Applyra AI</p>
              <p className="text-xs text-[#a78bfa]">
                <span className="blink mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[#22c55e] align-middle" />
                {state}
              </p>
            </div>
            <button
              onClick={() => setOpen(false)}
              aria-label="Close assistant"
              className="ml-auto rounded-lg border border-[#2c2942] px-2 py-1 text-sm text-[#a1a1aa] hover:text-white"
            >
              ✕
            </button>
          </div>
          <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
            {msgs.map((m, i) => (
              <div
                key={i}
                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  m.from === "ai" ? "bg-[#11101a] text-[#e9e6f5]" : "ml-auto bg-[#8b5cf6] text-white"
                }`}
              >
                {m.text}
              </div>
            ))}
            {(state === "Thinking" || state === "Processing Documents") && (
              <div className="flex gap-1 px-2 py-1" aria-label="AI is typing">
                <span className="typing-dot h-2 w-2 rounded-full bg-[#a78bfa]" />
                <span className="typing-dot h-2 w-2 rounded-full bg-[#a78bfa]" style={{ animationDelay: ".15s" }} />
                <span className="typing-dot h-2 w-2 rounded-full bg-[#a78bfa]" style={{ animationDelay: ".3s" }} />
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5 px-4 pb-2">
            {[
              "What documents do I need?",
              "Is my first application free?",
              "Is my screen private?",
              "Find me a scholarship",
            ].map((chip) => (
              <button
                key={chip}
                onClick={() => send(chip)}
                className="rounded-full border border-[#2c2942] px-2.5 py-1.5 text-xs text-[#c9c6d8] transition hover:border-[#8b5cf6]/60 hover:text-white"
              >
                {chip}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="flex gap-2 border-t border-[#262335] p-3"
          >
            <input
              aria-label="Message Applyra AI"
              className={inputCls}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Applyra AI…"
            />
            <button type="submit" className={btnPrimary} aria-label="Send message">
              Send
            </button>
          </form>
        </div>
      )}
    </>
  );
}

/* ---------------------------------- shell ---------------------------------- */

export type Section =
  | "overview"
  | "profile"
  | "vault"
  | "scholarships"
  | "applications"
  | "history"
  | "payments"
  | "notifications"
  | "security"
  | "support"
  | "admin"
  | "workspace";

const NAV: { id: Section; label: string; icon: string }[] = [
  { id: "overview", label: "Overview", icon: "🏠" },
  { id: "profile", label: "My Profile", icon: "👤" },
  { id: "vault", label: "Document Vault", icon: "🗂️" },
  { id: "scholarships", label: "Find Scholarships", icon: "🎓" },
  { id: "applications", label: "Active Applications", icon: "📨" },
  { id: "history", label: "Application History", icon: "🕘" },
  { id: "payments", label: "Payments", icon: "💳" },
  { id: "notifications", label: "Notifications", icon: "🔔" },
  { id: "security", label: "Security & Privacy", icon: "🔒" },
  { id: "support", label: "Support", icon: "💬" },
];
const MOBILE_NAV: Section[] = ["overview", "vault", "scholarships", "applications", "notifications"];

export function DashboardShell({
  session,
  onLogout,
}: {
  session: Session;
  onLogout: () => void;
}) {
  const [section, setSection] = useState<Section>("overview");
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [workspaceApp, setWorkspaceApp] = useState<ApplicationRow | null>(null);

  const go = (s: Section) => {
    setSection(s);
    setDrawer(false);
  };
  const navItems =
    session.student.role === "admin"
      ? [...NAV, { id: "admin" as Section, label: "Super Admin", icon: "🛡️" }]
      : NAV;

  const content: ReactNode = (() => {
    switch (section) {
      case "profile":
        return <ProfileForm session={session} />;
      case "vault":
        return <Vault />;
      case "scholarships":
        return <Scholarships go={go} />;
      case "applications":
        return (
          <Applications
            session={session}
            goWorkspace={(a) => {
              setWorkspaceApp(a);
              setSection("workspace");
            }}
          />
        );
      case "workspace":
        return workspaceApp ? (
          <Workspace app={workspaceApp} session={session} back={() => setSection("applications")} />
        ) : (
          <Applications
            session={session}
            goWorkspace={(a) => {
              setWorkspaceApp(a);
              setSection("workspace");
            }}
          />
        );
      case "history":
        return <History />;
      case "payments":
        return <Payments />;
      case "notifications":
        return <Notifications />;
      case "security":
        return <Security session={session} onLogout={onLogout} />;
      case "support":
        return <Support />;
      case "admin":
        return session.student.role === "admin" ? <Admin /> : <Overview session={session} go={go} />;
      default:
        return <Overview session={session} go={go} />;
    }
  })();

  const sidebar = (mobile: boolean) => (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 py-4">
        <Logo />
        {!mobile && (
          <button
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden rounded-lg border border-[#2c2942] px-2 py-1 text-xs text-[#a1a1aa] lg:block"
          >
            {collapsed ? "»" : "«"}
          </button>
        )}
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-2.5" aria-label="Dashboard">
        {navItems.map((n) => {
          const active = section === n.id || (n.id === "applications" && section === "workspace");
          return (
            <button
              key={n.id}
              onClick={() => go(n.id)}
              aria-current={active ? "page" : undefined}
              className={`relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                active ? "bg-[#8b5cf6]/15 text-white" : "text-[#a1a1aa] hover:bg-[#171522] hover:text-white"
              }`}
            >
              {active && (
                <span className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-full bg-[#8b5cf6]" />
              )}
              <span aria-hidden>{n.icon}</span>
              {(!collapsed || mobile) && <span>{n.label}</span>}
              {n.id === "notifications" && session.counts.notifications > 0 && (
                <span className="ml-auto rounded-full bg-[#8b5cf6] px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {session.counts.notifications}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <div className="border-t border-[#262335] p-3">
        {(!collapsed || mobile) && (
          <div className="mb-2 px-1">
            <p className="truncate text-sm font-semibold text-white">{session.student.fullName}</p>
            <p className="truncate text-xs text-[#a1a1aa]">
              {session.student.email}{" "}
              {session.student.emailVerified ? "· ✓ verified" : "· verification pending"}
            </p>
          </div>
        )}
        <button
          onClick={onLogout}
          className="w-full rounded-xl border border-[#2c2942] px-3 py-2.5 text-sm text-[#a1a1aa] transition hover:border-[#ef4444]/50 hover:text-[#fca5a5]"
        >
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#09090f] text-white">
      <aside
        className={`fixed inset-y-0 left-0 z-30 hidden border-r border-[#1d1b2c] bg-[#0d0c16] lg:block ${
          collapsed ? "w-[76px]" : "w-64"
        }`}
      >
        {sidebar(false)}
      </aside>
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button aria-label="Close menu" className="absolute inset-0 bg-black/70" onClick={() => setDrawer(false)} />
          <aside className="anim-in absolute inset-y-0 left-0 w-72 bg-[#0d0c16] shadow-2xl">
            {sidebar(true)}
          </aside>
        </div>
      )}
      <div className={collapsed ? "lg:pl-[76px]" : "lg:pl-64"}>
        <header className="pt-safe sticky top-0 z-20 flex items-center gap-3 border-b border-[#1d1b2c] bg-[#09090f]/85 px-4 py-3 backdrop-blur">
          <button
            onClick={() => setDrawer(true)}
            aria-label="Open menu"
            className="rounded-lg border border-[#2c2942] px-2.5 py-2 text-white lg:hidden"
          >
            ☰
          </button>
          <div className="lg:hidden">
            <Logo />
          </div>
          <p className="hidden text-sm text-[#a1a1aa] lg:block">
            {NAV.find((n) => n.id === section)?.label ??
              (section === "workspace" ? "AI Workspace" : "Super Admin")}
          </p>
          <div className="ml-auto flex items-center gap-2">
            <span
              className={`hidden rounded-full px-3 py-1.5 text-xs font-semibold sm:block ${
                session.student.freeCreditAvailable
                  ? "border border-[#22c55e]/30 bg-[#22c55e]/10 text-[#4ade80]"
                  : "border border-[#2c2942] bg-[#171522] text-[#a1a1aa]"
              }`}
            >
              {session.student.freeCreditAvailable ? "🎁 Free credit available" : "Next application $9.99"}
            </span>
            <button
              onClick={() => go("notifications")}
              aria-label="Notifications"
              className="relative rounded-xl border border-[#2c2942] bg-[#171522] px-3 py-2 text-base"
            >
              🔔
              {session.counts.notifications > 0 && (
                <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-[#8b5cf6] px-1 text-[10px] font-bold">
                  {session.counts.notifications}
                </span>
              )}
            </button>
            <span
              className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-[#8b5cf6] to-[#5b21b6] text-sm font-bold"
              aria-label={`Signed in as ${session.student.fullName}`}
            >
              {session.student.fullName.charAt(0).toUpperCase()}
            </span>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 pb-24 pt-5 sm:px-6 lg:pb-10" key={section}>
          {content}
        </main>
        <Footer />
      </div>
      <nav
        className="pb-safe fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-[#1d1b2c] bg-[#0d0c16]/95 backdrop-blur lg:hidden"
        aria-label="Mobile"
      >
        {MOBILE_NAV.map((id) => {
          const n = NAV.find((x) => x.id === id);
          if (!n) return null;
          const active = section === id || (id === "applications" && section === "workspace");
          return (
            <button
              key={id}
              onClick={() => go(id)}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium ${
                active ? "text-[#a78bfa]" : "text-[#a1a1aa]"
              }`}
            >
              <span className={`rounded-xl px-3 py-1 text-lg ${active ? "bg-[#8b5cf6]/20" : ""}`}>{n.icon}</span>
              {n.label.split(" ").slice(-1)[0]}
            </button>
          );
        })}
      </nav>
      <AiAssistant session={session} />
    </div>
  );
}
