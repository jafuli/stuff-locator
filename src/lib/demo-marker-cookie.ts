import { DEMO_MARKER_COOKIE, DEMO_MARKER_MAX_AGE_SECONDS } from "@/lib/demo";

/**
 * Browser-side writes of the demo marker cookie (see DEMO_MARKER_COOKIE).
 * Set by /demo once start_demo has succeeded; cleared when the demo ends
 * (sign-out) and on the "Your demo has ended" page. Not HttpOnly, on
 * purpose: it is written by the page that starts the demo, and holds
 * nothing worth stealing.
 */
function secureAttribute(): string {
  return window.location.protocol === "https:" ? "; Secure" : "";
}

export function setDemoMarker(): void {
  document.cookie = `${DEMO_MARKER_COOKIE}=1; Path=/; Max-Age=${String(DEMO_MARKER_MAX_AGE_SECONDS)}; SameSite=Lax${secureAttribute()}`;
}

export function clearDemoMarker(): void {
  document.cookie = `${DEMO_MARKER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secureAttribute()}`;
}
