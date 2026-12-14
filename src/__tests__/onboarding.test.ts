import { expect, test } from "vitest";
import { shouldShowOnboarding } from "@/lib/onboarding";

test.each([
  { onboardingCompletedAt: null, isDemo: false, itemCount: 0, expected: true, why: "a new, empty household" },
  { onboardingCompletedAt: null, isDemo: true, itemCount: 12, expected: true, why: "a seeded demo" },
  { onboardingCompletedAt: null, isDemo: false, itemCount: 3, expected: false, why: "an older household with items" },
  {
    onboardingCompletedAt: "2026-12-13T10:00:00Z",
    isDemo: false,
    itemCount: 0,
    expected: false,
    why: "finished, then emptied",
  },
  {
    onboardingCompletedAt: "2026-12-13T10:00:00Z",
    isDemo: true,
    itemCount: 12,
    expected: false,
    why: "a finished demo",
  },
])("$why → $expected", ({ expected, ...household }) => {
  expect(shouldShowOnboarding(household)).toBe(expected);
});
