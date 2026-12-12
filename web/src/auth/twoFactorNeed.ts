import type { components } from "@harbor/core";

type Strength = components["schemas"]["Strength"];
type Me = { twoFactor?: components["schemas"]["TwoFactorNeed"] } | null;

const RANK: Record<Strength, number> = { none: 0, weak: 1, strong: 2 };

/** The order of strengths: none < weak < strong. */
export function strengthRank(s: Strength | undefined): number {
  return s ? RANK[s] : 0;
}

/** True when the place needs a stronger session than the viewer has (#634). */
export function needsTwoFactorStep(me: Me): boolean {
  const tf = me?.twoFactor;
  return !!tf && strengthRank(tf.session) < strengthRank(tf.required);
}
