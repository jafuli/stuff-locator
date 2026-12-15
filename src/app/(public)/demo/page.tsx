import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { DemoSignOutFirst } from "@/components/demo-sign-out-first";
import { DemoStart } from "@/components/demo-start";
import { SiteHeader } from "@/components/site-header";
import { textLinkClassName } from "@/components/ui/text-link";
import { DEMO_PARTNER_NAME } from "@/lib/demo";
import { ONBOARDING_PATH, STUFF_PATH } from "@/lib/routes";
import { createClient } from "@/server/db/server";

export const metadata: Metadata = {
  title: "Try the demo · Stuff Locator",
  description: "A throwaway sample household, yours for a day.",
  // Every visit that runs the page makes a user; nothing to index here.
  robots: { index: false, follow: false },
};

// The demo's front door (ADR 0017), linked from the portfolio and the
// README. Three cases, decided here on the server:
//   - signed in with a real account: say so and offer to sign out first,
//     never sign anyone out silently;
//   - an anonymous session whose demo still exists: straight back to it,
//     no new user;
//   - anything else (no session, or one for a deleted user): DemoStart,
//     which runs Turnstile, signs in anonymously and seeds a household.
//     An anonymous session with no household resumes with that same user.
export default async function DemoPage() {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user && user.is_anonymous !== true) {
    return (
      <>
        <SiteHeader homeLink />
        <main className="flex flex-col gap-4">
          <h1 className="text-display text-ink">Try the demo</h1>
          <p className="text-body text-ink">
            You&apos;re signed in{user.email ? ` as ${user.email}` : ""}. The demo runs in its own sample household, so
            sign out first to try it. Your own household stays as it is.
          </p>
          <DemoSignOutFirst />
          <Link href={STUFF_PATH} className={textLinkClassName({ muted: true })}>
            Back to my stuff
          </Link>
        </main>
      </>
    );
  }

  let resume = false;
  if (user) {
    const { data: membership } = await supabase
      .from("household_members")
      .select("household_id")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle();
    if (membership) {
      // To the onboarding page, which sends a finished one on to the Stuff
      // screen: going to the Stuff screen first would show it before its
      // own redirect to an unfinished wizard.
      redirect(ONBOARDING_PATH);
    }
    resume = true;
  }

  return (
    <>
      <SiteHeader homeLink />
      <main className="flex flex-col gap-4">
        <h1 className="text-display text-ink">Try the demo</h1>
        <p className="text-body text-ink">
          You get your own sample household for a day, shared with {DEMO_PARTNER_NAME}, a made-up partner. Stash, move,
          search and delete as you like: nobody else sees it, and it&apos;s deleted when you sign out.
        </p>
        <DemoStart resume={resume} />
      </main>
    </>
  );
}
