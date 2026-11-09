/**
 * Turns a Stripe requirement code into words a finance officer can act on.
 *
 * Stripe names each outstanding item with a machine code, for example
 * "person.id_numbers.us_ssn_last_4". Those codes are for developers. The person reading
 * our Finances page is the treasurer or the harbormaster, and they need to know what to
 * fetch from a filing cabinet.
 *
 * The table uses the Accounts v2 codes. They do NOT match the older Accounts v1 names:
 * v2 says "person.date_of_birth.day" where v1 said "individual.dob.day". The codes below
 * were taken from a real municipality account, not from memory.
 *
 * Several codes describe one human task. Stripe asks for the day, the month and the year
 * of a birth date as three requirements. A person provides one date. Items therefore
 * carry a `key`, and the page shows one line for each key.
 */

export type FriendlyRequirement = {
  /** A stable name for the human task. Several codes can share one. */
  key: string;
  /** What to provide, in plain words. */
  label: string;
  /** Where the value comes from, when that is not obvious. */
  hint?: string;
};

// Exact Accounts v2 codes, seen on a real account.
const KNOWN: Record<string, FriendlyRequirement> = {
  "external_account": {
    key: "bank",
    label: "Bank account details",
    hint: "The account where the municipality receives its money. You need the routing number and the account number.",
  },
  "configuration.merchant.support.phone": {
    key: "support_phone",
    label: "A public phone number",
    hint: "Stripe shows this number to anyone who queries a payment. The harbormaster's office number is suitable.",
  },
  "configuration.merchant.support.email": {
    key: "support_email",
    label: "A public email address",
    hint: "Stripe shows this address to anyone who queries a payment.",
  },
  "configuration.merchant.support.url": { key: "support_url", label: "A public support web page" },
  "configuration.merchant.statement_descriptor": {
    key: "descriptor",
    label: "The name that appears on a card statement",
    hint: "Customers see this on their bank statement. For example: PROVINCETOWN HARBOR.",
  },
};

// Codes that share a prefix and describe one task.
const GROUPS: Array<{ prefix: string; item: FriendlyRequirement }> = [
  {
    // Stripe support opened a question about the business (Accounts v2 names these
    // "inquiry.…", e.g. inquiry.other_business_inquiry). It is answered in Stripe's form.
    prefix: "inquiry",
    item: {
      key: "inquiry",
      label: "Answer a question from Stripe",
      hint: "Stripe's team asked about the municipality's business. Open Stripe's form to read the question and answer it.",
    },
  },
  {
    prefix: "identity.attestations.terms_of_service",
    item: { key: "tos", label: "Acceptance of Stripe's terms", hint: "Stripe records this when the representative accepts the terms in the form." },
  },
  {
    prefix: "identity.attestations.directorship_declaration",
    item: { key: "directors", label: "Confirmation that every director is listed" },
  },
  {
    prefix: "identity.attestations.ownership_declaration",
    item: { key: "owners", label: "Confirmation that every owner is listed" },
  },
  {
    prefix: "person.date_of_birth",
    item: { key: "dob", label: "Date of birth for the account representative" },
  },
  {
    prefix: "person.id_numbers.us_ssn_last_4",
    item: {
      key: "ssn4",
      label: "Last 4 digits of the representative's Social Security number",
      hint: "Stripe uses this to confirm identity. Harbor Master never sees it or stores it.",
    },
  },
  {
    prefix: "person.id_numbers",
    item: {
      key: "ssn",
      label: "The representative's Social Security number",
      hint: "Stripe uses this to confirm identity. Harbor Master never sees it or stores it.",
    },
  },
  {
    prefix: "person.address",
    item: { key: "person_address", label: "Home address of the account representative" },
  },
  {
    prefix: "person.name",
    item: { key: "person_name", label: "Legal name of the account representative" },
  },
  {
    prefix: "person.relationship.title",
    item: { key: "title", label: "Job title of the account representative", hint: "For example: Harbormaster, or Town Treasurer." },
  },
  {
    prefix: "person.documents",
    item: {
      key: "person_doc",
      label: "Photo identification for the account representative",
      hint: "A driver's licence or passport, photographed or scanned.",
    },
  },
  {
    prefix: "identity.business_details.registered_name",
    item: { key: "legal_name", label: "Legal name of the municipality" },
  },
  {
    prefix: "identity.business_details.id_numbers",
    item: { key: "ein", label: "Employer Identification Number (EIN) of the municipality" },
  },
  {
    prefix: "identity.business_details.address",
    item: { key: "org_address", label: "Address of the municipality" },
  },
  {
    prefix: "identity.business_details.url",
    item: { key: "org_url", label: "Website address of the municipality" },
  },
  {
    prefix: "identity.business_details.documents",
    item: {
      key: "org_doc",
      label: "A letter on municipal letterhead",
      hint: "A letter that states this person may act for the municipality. Stripe replies within 24 hours, then verifies 2 to 3 days after a valid letter.",
    },
  },
];

/** Sentence-cases a dotted code, so an unknown item still reads as English. */
function humanize(code: string): string {
  const words = code.replace(/[._]/g, " ").trim();
  if (!words) return "Information Stripe has not named";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function friendlyRequirement(code: string): FriendlyRequirement {
  const raw = (code ?? "").trim();
  if (!raw) return { key: "unknown", label: "Information Stripe has not named" };

  if (KNOWN[raw]) return KNOWN[raw];
  for (const g of GROUPS) {
    if (raw === g.prefix || raw.startsWith(g.prefix + ".")) return g.item;
  }
  // Stripe adds requirements over time. Keep the code as the key so two unknown items
  // stay separate, but never show the dotted path.
  return { key: raw, label: humanize(raw) };
}

/**
 * Collapses the raw codes into the list of tasks a person actually performs, in the order
 * Stripe returned them. Three date-of-birth codes become one "Date of birth" line.
 */
export function friendlyRequirements(codes: string[]): FriendlyRequirement[] {
  const seen = new Set<string>();
  const out: FriendlyRequirement[] = [];
  for (const c of codes ?? []) {
    const f = friendlyRequirement(c);
    if (seen.has(f.key)) continue;
    seen.add(f.key);
    out.push(f);
  }
  return out;
}
