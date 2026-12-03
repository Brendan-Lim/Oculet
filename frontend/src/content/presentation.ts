// Presentation aliases for the PUBLIC landing illustration and the public demo (final polish §6). One source of truth.
// They change visible labels only. Entity kinds, IDs, relationships, operation parameters, frozen benchmark inputs,
// the recorded historical capture and every backend identifier are unchanged. Local mode always shows the store's own
// record titles. Each alias was chosen from the record's actual role:
//   "Orchard & Pike"    → existingCustomer : kind Customer; the customer the launch commitment was made to
//   "Bellwether Studio" → pilotProspect    : kind Lead, recorded "potential, not qualified"; asked about a pilot
//   "Account enablement"→ onboarding       : kind Commitment, written by the local scenario under the event key
//                                            "training": customer training for the account, i.e. part of onboarding
// No industry, qualification or commercial relationship is added.
export const NAMES = {
  existingCustomer: "Existing customer",
  existingCustomerLower: "existing customer",
  pilotProspect: "Pilot prospect",
  onboarding: "Customer onboarding",
  onboardingShort: "Onboarding",
  onboardingLower: "customer onboarding",
} as const;
export type NameKey = keyof typeof NAMES;
/** Replace {{key}} placeholders in the static markup. */
export const withNames = (html: string) => html.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in NAMES ? NAMES[k as NameKey] : m));
