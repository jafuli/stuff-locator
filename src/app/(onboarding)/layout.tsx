import { DemoMarkerForSession } from "@/components/demo-marker-for-session";

// The guided onboarding's frame (ONBOARDING_PATH): signed in, like (app),
// but with no floating nav or its clearance. The wizard is the one way
// forward and has its own "Skip guided setup", so the Stuff / Activity tabs
// and the household button would be a second, unguided exit. The layout tree
// decides the frame, as everywhere else (ADR 0013); see ADR 0017 for why the
// wizard got its own route.
export default function OnboardingLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <DemoMarkerForSession />
      {children}
    </>
  );
}
