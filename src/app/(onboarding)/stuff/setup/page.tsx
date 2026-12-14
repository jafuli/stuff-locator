import { redirect } from "next/navigation";
import { GuidedOnboarding } from "@/components/guided-onboarding";
import { shouldShowOnboarding } from "@/lib/onboarding";
import { STUFF_PATH } from "@/lib/routes";
import { ONBOARDING_HEADING } from "@/lib/stuff-heading";
import { createClient } from "@/server/db/server";
import { loadStuffEntries } from "@/server/services/stuff-entries";

// The guided onboarding (ONBOARDING_PATH). The Stuff screen sends a household
// here while shouldShowOnboarding says so; this page sends it back once it
// doesn't (finished, skipped, or opened by URL later), so the two never
// disagree. Anything unusual (no household yet, a demo never seeded) goes to
// the Stuff screen too, which already handles it.
export default async function Page() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/sign-in");
  }

  // Oldest membership first, as on the Stuff screen.
  const { data: membership, error: membershipError } = await supabase
    .from("household_members")
    .select("household_id")
    .eq("user_id", user.id)
    .order("joined_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (membershipError) {
    throw new Error(membershipError.message);
  }
  if (!membership) {
    redirect(STUFF_PATH);
  }

  const [{ entries, locations }, householdResult] = await Promise.all([
    loadStuffEntries(supabase, membership.household_id),
    supabase
      .from("households")
      .select("onboarding_completed_at, demo_expires_at")
      .eq("id", membership.household_id)
      .single(),
  ]);
  if (householdResult.error) {
    throw new Error(householdResult.error.message);
  }

  const isDemo = householdResult.data.demo_expires_at !== null;
  const show = shouldShowOnboarding({
    onboardingCompletedAt: householdResult.data.onboarding_completed_at,
    isDemo,
    itemCount: entries.length,
  });
  if (!show) {
    redirect(STUFF_PATH);
  }

  return (
    <main className="flex flex-col gap-4 px-gutter pt-6">
      <h1 className="text-display text-ink">{ONBOARDING_HEADING}</h1>
      <GuidedOnboarding householdId={membership.household_id} locations={locations} isDemo={isDemo} />
    </main>
  );
}
