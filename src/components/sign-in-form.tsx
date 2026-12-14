"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { useFieldErrors } from "@/components/use-field-errors";
import { HouseholdBootstrapNotice } from "@/components/household-bootstrap-notice";
import { CAPTCHA_FAILED_MESSAGE, CAPTCHA_INTERACTION_MESSAGE, useCaptcha } from "@/components/turnstile";
import { BOOTSTRAP_NOTICE_AUTO_CONTINUE_MS, triggerHouseholdBootstrap } from "@/lib/household-bootstrap-client";
import { validateEmail, validateSignInPassword } from "@/lib/auth-validation";
import { redeemInviteAndGetHouseholdName, type RedeemInviteResult } from "@/lib/redeem-invite-client";
import { DEFAULT_REDIRECT_PATH, withNextParam } from "@/lib/safe-redirect-path";
import { createClient } from "@/server/db/client";
import { textLinkClassName } from "@/components/ui/text-link";

/** On-screen order, for where focus goes after a failed submit. */
const FIELDS = ["email", "password"] as const;

export interface SignInFormProps {
  /**
   * When set, a successful sign-in redeems this invite code BEFORE the
   * usual household-bootstrap check runs, instead of navigating to the Stuff screen —
   * see SignUpFormProps' own doc comment (identical reasoning) and
   * /join/[code]/page.tsx.
   */
  invite?: {
    code: string;
    onRedeemed: (result: RedeemInviteResult) => void;
  };
  /**
   * Where to land after a successful sign-in — the return-to path the
   * proxy attached when it bounced a signed-out visitor here. Already
   * validated by src/app/(public)/sign-in/page.tsx (safeRedirectPath), which is
   * the only place this arrives from untrusted input; defaults to the Stuff screen (DEFAULT_REDIRECT_PATH).
   */
  next?: string;
}

/**
 * Standalone sign-in form — calls the browser Supabase client directly
 * (src/server/db/client.ts). Always redirects to `next` (the Stuff screen by
 * default) on success (or, with
 * `invite` set, redeems the invite instead); there's no confirmation branch
 * here the way there is for sign-up.
 *
 * The rejected-credentials error surfaces Supabase's own message verbatim
 * (e.g. "Invalid login credentials") rather than a generic "wrong email or
 * password" — deliberate per this task's Acceptance Criteria, discussed in
 * the PR description's "Worth a closer look".
 *
 * Every successful sign-in also makes sure the user belongs to a household
 * (POST /api/household/bootstrap) before redirecting. Unlike SignUpForm,
 * there's no branch to skip here — signInWithPassword only succeeds with a
 * session — so this is also where a user who signed up under
 * enable_confirmations=true gets bootstrapped for the first time.
 */
export function SignInForm({ invite, next = DEFAULT_REDIRECT_PATH }: SignInFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const {
    fieldErrors,
    report,
    clear,
    inputs: { email: emailInputRef, password: passwordInputRef },
  } = useFieldErrors(FIELDS);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showBootstrapNotice, setShowBootstrapNotice] = useState(false);
  const autoContinueTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captcha = useCaptcha({
    // Ticking the box answers CAPTCHA_INTERACTION_MESSAGE, so it goes then.
    onToken: () => {
      setSubmitError((current) => (current === CAPTCHA_INTERACTION_MESSAGE ? null : current));
    },
  });

  useEffect(() => {
    return () => {
      if (autoContinueTimeout.current !== null) {
        clearTimeout(autoContinueTimeout.current);
      }
    };
  }, []);

  function navigateAfterSignIn() {
    if (autoContinueTimeout.current !== null) {
      clearTimeout(autoContinueTimeout.current);
    }
    router.push(next);
    router.refresh();
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    // On a failure, focus moves to the first invalid field.
    const hasErrors = report({
      email: validateEmail(email),
      password: validateSignInPassword(password),
    });
    if (hasErrors) {
      return;
    }

    // The bot check is showing its box and waiting for the visitor: say so
    // now rather than spin until they find it (docs/ux-rules.md rule 19).
    if (captcha.needsInteraction()) {
      setSubmitError(CAPTCHA_INTERACTION_MESSAGE);
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);
    // Supabase Auth requires a Turnstile token on every password sign-in
    // (ADR 0017). Tokens are single-use, so the widget is reset after each
    // attempt, whatever its outcome.
    const captchaToken = await captcha.waitForToken();
    if (captchaToken === null) {
      // Ask the widget again, so the next submit has a chance.
      captcha.reset();
      setIsSubmitting(false);
      setSubmitError(CAPTCHA_FAILED_MESSAGE);
      return;
    }
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } });
    captcha.reset();

    if (error) {
      setIsSubmitting(false);
      setSubmitError(error.message);
      return;
    }

    if (invite) {
      // Redeem BEFORE bootstrap, and bootstrap only if the redeem worked:
      // same reasoning as SignUpForm's invite branch. A refused join never
      // creates a household; JoinInviteFlow offers that as a choice.
      const result = await redeemInviteAndGetHouseholdName(supabase, invite.code);
      if (result.ok) {
        await triggerHouseholdBootstrap();
      }
      setIsSubmitting(false);
      invite.onRedeemed(result);
      return;
    }

    // Deliberately still isSubmitting through this await, not just the
    // signInWithPassword call above: re-enabling the button here would let
    // an impatient double-click start a second sign-in/bootstrap cycle for
    // the same user before this one's household check has even run —
    // exactly the "two concurrent bootstrap calls" race
    // src/server/services/household.ts's own doc comment names as a rare
    // edge case, made trivially reachable from one tab otherwise.
    const bootstrapped = await triggerHouseholdBootstrap();
    setIsSubmitting(false);
    if (!bootstrapped) {
      console.error("[household-bootstrap] failed to ensure a household after sign-in");
      setShowBootstrapNotice(true);
      autoContinueTimeout.current = setTimeout(navigateAfterSignIn, BOOTSTRAP_NOTICE_AUTO_CONTINUE_MS);
      return;
    }
    navigateAfterSignIn();
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-3">
      <FormField
        id="sign-in-email"
        label="Email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(value) => {
          setEmail(value);
          clear("email");
        }}
        ref={emailInputRef}
        error={fieldErrors.email}
        disabled={isSubmitting}
      />
      <FormField
        id="sign-in-password"
        label="Password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(value) => {
          setPassword(value);
          clear("password");
        }}
        ref={passwordInputRef}
        error={fieldErrors.password}
        disabled={isSubmitting}
      />
      <Link href="/forgot-password" className={textLinkClassName({ muted: true })}>
        Forgot your password?
      </Link>
      {captcha.widget}
      {submitError ? (
        <p role="alert" className="text-meta text-signal">
          {submitError}
        </p>
      ) : null}
      {showBootstrapNotice ? <HouseholdBootstrapNotice onContinue={navigateAfterSignIn} /> : null}
      <Button type="submit" variant="primary" isLoading={isSubmitting}>
        {isSubmitting ? "Signing in…" : "Sign in"}
      </Button>
      {/* Same reasoning as SignUpForm's own suppressed footer link — see
          that component's comment. */}
      {!invite ? (
        <p className="text-center text-meta text-muted">
          Don&apos;t have an account?{" "}
          <Link href={withNextParam("/sign-up", next)} className={textLinkClassName({ inline: true })}>
            Sign up
          </Link>
        </p>
      ) : null}
    </form>
  );
}
