import { headers } from "next/headers";
import { DemoMarker } from "@/components/demo-marker";
import { DEMO_SESSION_HEADER } from "@/lib/demo";

/**
 * The "Demo household" line, when this request belongs to a live demo
 * (ADR 0017). The proxy, which already verified the session's claims, sets
 * DEMO_SESSION_HEADER for a live anonymous session, and only demo users are
 * anonymous (create_household and redeem_invite refuse them, SL006), so no
 * database read is needed. Used by the (app) and (onboarding) layouts.
 */
export async function DemoMarkerForSession() {
  const isDemo = (await headers()).get(DEMO_SESSION_HEADER) === "1";
  return isDemo ? <DemoMarker /> : null;
}
