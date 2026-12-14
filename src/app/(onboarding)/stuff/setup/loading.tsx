import { ONBOARDING_HEADING } from "@/lib/stuff-heading";

// The heading at once while the household's places are read; the wizard's
// card follows.
export default function Loading() {
  return (
    <main className="flex flex-col gap-4 px-gutter pt-6">
      <h1 className="text-display text-ink">{ONBOARDING_HEADING}</h1>
    </main>
  );
}
