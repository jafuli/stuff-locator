import { SiteHeader } from "@/components/site-header";
import { JoinInviteFlow } from "@/components/join-invite-flow";
import { inviteLandingView } from "@/lib/invite-landing";
import { readJoinFacts } from "@/lib/invite-status";
import { createClient } from "@/server/db/server";

// Redeem-invite landing, the other half of Invite partner's
// `${origin}/join/${code}` link (invite-panel.tsx).
//
// Before any form, the invite itself is checked here, server-side, through
// invite_status() (facts only: live / used / expired / unknown, full,
// already a member). A used, full, expired or unknown invite gets its
// message and no sign-up form, so nobody creates an account only to be
// refused. Only a live invite to a household with room gets
// JoinInviteFlow's sign-up/sign-in (or, signed in, an immediate redeem).
//
// A failed read throws into error.tsx (Retry); loading.tsx covers the
// wait. Both are this segment's own.
export default async function Page(props: PageProps<"/join/[code]">) {
  const { code } = await props.params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const result = await readJoinFacts(supabase, code, user?.id ?? null);
  if (!result.ok) {
    throw new Error(result.error);
  }

  return (
    <>
      <SiteHeader homeLink />
      <main className="flex flex-col gap-4">
        <JoinInviteFlow code={code} initiallySignedIn={Boolean(user)} initialView={inviteLandingView(result.facts)} />
      </main>
    </>
  );
}
