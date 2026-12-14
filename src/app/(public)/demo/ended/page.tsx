import type { Metadata } from "next";
import Link from "next/link";
import { DemoEndedCleanup } from "@/components/demo-ended";
import { SiteHeader } from "@/components/site-header";
import { buttonClassName } from "@/components/ui/button";
import { DEMO_PATH } from "@/lib/routes";

export const metadata: Metadata = {
  title: "Your demo has ended · Stuff Locator",
  robots: { index: false, follow: false },
};

// Where a demo ends (ADR 0017): after Sign out, and wherever the proxy
// sends a browser still holding a session for a demo that has been deleted
// (src/server/db/update-session.ts). Never an error page or an empty app.
export default function DemoEndedPage() {
  return (
    <>
      <SiteHeader homeLink />
      <main className="flex flex-col gap-4">
        <h1 className="text-display text-ink">Your demo has ended</h1>
        <p className="text-body text-ink">
          A demo household is deleted when you sign out, or a day after it was made. Nothing from it was kept.
        </p>
        <Link href={DEMO_PATH} className={buttonClassName("primary", "w-full sm:w-fit")}>
          Start a new demo
        </Link>
        <DemoEndedCleanup />
      </main>
    </>
  );
}
