/**
 * Whether a household sees the guided onboarding (ONBOARDING_PATH) instead
 * of the Stuff screen. The Stuff screen redirects to the wizard when this is
 * true and the wizard redirects back when it's false, so both ask this one
 * function and can't disagree.
 *
 * - Not once the household has finished or skipped it
 *   (households.onboarding_completed_at).
 * - An empty household: yes.
 * - A demo (ADR 0017) is seeded before the reviewer arrives, so it has items
 *   and still gets the wizard, over the seeded places.
 * - Any other household with items: no. Households created before the column
 *   existed have items and a NULL, and must not suddenly see onboarding.
 */
export function shouldShowOnboarding(household: {
  onboardingCompletedAt: string | null;
  isDemo: boolean;
  itemCount: number;
}): boolean {
  return household.onboardingCompletedAt === null && (household.itemCount === 0 || household.isDemo);
}
