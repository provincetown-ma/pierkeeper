// The unified custom-field requirement model (mirrors backend internal/fields). One enum across
// permit types, vessel types, and the applicant profile: a field is gated when the form is
// SUBMITTED, when the permit is APPROVED, or not at all.
export type Requirement = "optional" | "required_to_submit" | "required_to_approve";

export const REQUIREMENTS: Requirement[] = ["optional", "required_to_submit", "required_to_approve"];

// Human labels for the requirement selector in the HM builders.
export const REQUIREMENT_LABELS: Record<Requirement, string> = {
  optional: "Optional",
  required_to_submit: "Required to submit",
  required_to_approve: "Required to approve",
};

export const requiredAtSubmit = (r?: string): boolean => r === "required_to_submit";
export const requiredAtApprove = (r?: string): boolean => r === "required_to_approve";
export const isRequired = (r?: string): boolean =>
  r === "required_to_submit" || r === "required_to_approve";
