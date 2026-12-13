import { headers } from "next/headers";
import { AppChromeProvider } from "@/components/app-chrome";
import { DemoMarker } from "@/components/demo-marker";
import { NavClearance, SiteNav } from "@/components/site-nav";
import { DEMO_SESSION_HEADER } from "@/lib/demo";

// The signed-in app's frame: every route in this group gets the floating
// nav (Stuff / Activity tabs and the household button) and the clearance
// that keeps it from covering the last row. Routes outside the group (the
// marketing home, auth pages, the invite landing, the root 404) don't
// render it at all. ADR 0013 records why this is a layout and not a
// pathname check or a CSS rule.
//
// SiteNav is position: fixed, so it can sit inside the root layout's scroll
// container without scrolling with the page.
//
// AppChromeProvider lets a page hide the nav (the guided onboarding does,
// for every household).
//
// In a demo household (ADR 0017) every screen starts with a quiet "Demo
// household" line. Whether this is one comes from the proxy, which already
// verified the session's claims: it sets DEMO_SESSION_HEADER for a live
// anonymous session, and only demo users are anonymous (create_household
// and redeem_invite refuse them, SL006), so no database read is needed.
// /~offline is outside the proxy's matcher, so the service worker's
// precached copy of it never carries the marker.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const isDemo = (await headers()).get(DEMO_SESSION_HEADER) === "1";
  return (
    <AppChromeProvider>
      {isDemo ? <DemoMarker /> : null}
      {children}
      <NavClearance />
      <SiteNav />
    </AppChromeProvider>
  );
}
