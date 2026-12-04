/**
 * Static content ported verbatim from applyra-2's client/src/App.tsx.
 * These are constants, not server data: the 4-opportunity catalog, the 6
 * document categories, and the 10-stage workspace list. Official URLs are
 * copied exactly as in applyra-2 — no URL was invented. Fulbright has no
 * direct URL in the original (it directs students to usefp.org by name).
 */

export type Opportunity = {
  id: string;
  name: string;
  provider: string;
  country: string;
  level: string;
  funding: string;
  blurb: string;
  minCgpa: number | null;
  degreeLevels: string[];
  requiredDocTypes: string[];
  languageRequired: boolean;
  url: string | null;
  urlLabel: string;
};

export const OPPORTUNITIES: Opportunity[] = [
  {
    id: "chevening",
    name: "Chevening Scholarship",
    provider: "UK Government (FCDO)",
    country: "United Kingdom",
    level: "Master's",
    funding:
      "Fully funded — tuition, living costs and travel for a one-year UK master's",
    blurb:
      "The UK government's global scholarship for future leaders. You choose three eligible UK master's courses and apply through Chevening's own online system.",
    minCgpa: null,
    degreeLevels: ["master", "bachelor"],
    requiredDocTypes: ["Passport", "University transcripts", "CV or resume"],
    languageRequired: false,
    url: "https://www.chevening.org/resource-hub/guidance/online-application-system/",
    urlLabel: "Official Chevening guidance",
  },
  {
    id: "erasmus",
    name: "Erasmus Mundus Joint Masters",
    provider: "European Union (EACEA)",
    country: "Europe (multiple countries)",
    level: "Master's",
    funding:
      "Fully funded for scholarship holders — participation costs plus a monthly allowance",
    blurb:
      "Joint master's degrees run by universities in at least three European countries. There is no single portal: you pick a programme in the official catalogue and apply to that consortium. Most programmes take applications between October and January.",
    minCgpa: null,
    degreeLevels: ["master", "bachelor"],
    requiredDocTypes: [
      "Passport",
      "University transcripts",
      "CV or resume",
      "Motivation letter",
    ],
    languageRequired: true,
    url: "https://www.eeas.europa.eu/delegations/honduras/erasmus-mundus-joint-masters_en",
    urlLabel: "Official Erasmus Mundus overview",
  },
  {
    id: "daad",
    name: "DAAD Scholarships",
    provider: "German Academic Exchange Service",
    country: "Germany",
    level: "Master's / PhD",
    funding:
      "Varies by programme — many cover monthly payments, travel and insurance",
    blurb:
      "Germany's official scholarship database. Funding, deadlines and requirements differ per programme, so always confirm the details on the programme page inside the DAAD database.",
    minCgpa: null,
    degreeLevels: ["master", "bachelor", "phd"],
    requiredDocTypes: [
      "University transcripts",
      "CV or resume",
      "Motivation letter",
    ],
    languageRequired: true,
    url: "https://www2.daad.de/deutschland/stipendium/datenbank/en/21148-scholarship-database/?status=3&origin=32&subjectGrps&intention&daad=1&q&page=4&target&back=1",
    urlLabel: "Official DAAD scholarship database",
  },
  {
    id: "fulbright",
    name: "Fulbright Student Program (Pakistan)",
    provider: "USEFP",
    country: "United States",
    level: "Master's / PhD",
    funding: "Fully funded — tuition, living stipend, airfare and health cover",
    blurb:
      "For Pakistani citizens applying through USEFP for graduate study in the US. The 2027 round has closed and the next round has not been announced yet — prepare your documents now and check USEFP's official website for the announcement. GRE is required; clinical medicine is excluded.",
    minCgpa: null,
    degreeLevels: ["master", "bachelor", "phd"],
    requiredDocTypes: [
      "University transcripts",
      "CV or resume",
      "Personal statement",
    ],
    languageRequired: false,
    url: null,
    urlLabel: "Apply via USEFP's official website (usefp.org)",
  },
];

export const DOC_CATEGORIES: { name: string; types: string[] }[] = [
  {
    name: "Identity",
    types: ["Passport", "CNIC", "National ID", "Passport-size photograph"],
  },
  {
    name: "Academic",
    types: [
      "Matric certificate",
      "Intermediate certificate",
      "School transcripts",
      "University transcripts",
      "Current enrollment certificate",
      "Student ID",
      "Degree certificates",
    ],
  },
  {
    name: "Language",
    types: ["IELTS", "TOEFL", "Duolingo", "Other language certificate"],
  },
  {
    name: "Application documents",
    types: [
      "CV or resume",
      "Statement of Purpose",
      "Personal statement",
      "Motivation letter",
      "Recommendation letters",
      "Experience certificates",
      "Research documents",
      "Portfolio",
    ],
  },
  {
    name: "Financial",
    types: [
      "Bank statement",
      "Sponsor letter",
      "Income certificate",
      "Financial support document",
    ],
  },
  { name: "Other", types: ["Additional supporting document"] },
];

/**
 * The 10-stage workspace as shown to students.
 *
 * KNOWN GAP (carried over from applyra-2, documented, not fixed by the
 * frontend): the server's advanceWorkspace caps at stage 7
 * (`Math.min(stage + 1, 7)`). Stages 8–10 (Student confirmation,
 * Submission, Confirmation verification) can therefore never be reached by
 * the AI — stage 7 is "Awaiting student action" and the UI must render it
 * honestly: the workspace shows "Waiting for you — your turn", never fakes
 * a "Submitted" state, and the only way forward is the student completing
 * the final steps on the official portal themselves. See PORTING-NOTES.md.
 */
export const STAGES = [
  "Eligibility checking",
  "Document verification",
  "Authorization",
  "Payment verification",
  "Browser session initialization",
  "Form completion",
  "Document upload",
  "Student confirmation",
  "Submission",
  "Confirmation verification",
];

/** Server-side advance cap: the AI never advances past this stage index. */
export const MAX_ADVANCE_STAGE = 7;

export const ACCEPTED = ".pdf,.jpg,.jpeg,.png,.doc,.docx";

/** Pricing — first application FREE per verified identity, then $9.99. */
export const FEE_USD = "9.99";
/** PKR equivalent shown in the original UI. The exact live figure comes
 * from GET /api/payments/config (feePkr); this is only the display default
 * used before that config loads. */
export const FEE_PKR_DISPLAY = "2,800";

/** Footer owner line — required on every public page. */
export const OWNER_LINE = "Created & Developed by Bilal Faisal";
export const COPYRIGHT_LINE = "© 2026 Applyra. All Rights Reserved.";
