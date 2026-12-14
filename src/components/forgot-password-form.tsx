"use client";

import Link from "next/link";
import { useState, type SubmitEvent } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { useFieldErrors } from "@/components/use-field-errors";
import { CAPTCHA_FAILED_MESSAGE, CAPTCHA_INTERACTION_MESSAGE, useCaptcha } from "@/components/turnstile";
import { validateEmail } from "@/lib/auth-validation";
import { createClient } from "@/server/db/client";
import { textLinkClassName } from "@/components/ui/text-link";

const FIELDS = ["email"] as const;

/**
 * Standalone forgot-password form — calls the browser Supabase client
 * directly (src/server/db/client.ts), same shape as SignInForm/SignUpForm.
 *
 * Always shows the same generic confirmation once a submit attempt
 * completes, regardless of the outcome: Supabase's resetPasswordForEmail
 * never reveals whether an account exists for the given email (returns no
 * error either way, by design, to prevent account enumeration), and a
 * genuine failure (network, rate limit) would look identical from the
 * outside if it were surfaced differently — doing so would just reopen the
 * same enumeration risk in a different shape. Any real error is still
 * logged for debugging, never shown in the UI.
 */
export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const {
    fieldErrors,
    report,
    clear,
    inputs: { email: emailInputRef },
  } = useFieldErrors(FIELDS);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const captcha = useCaptcha({
    // Ticking the box answers CAPTCHA_INTERACTION_MESSAGE, so it goes then.
    onToken: () => {
      setSubmitError((current) => (current === CAPTCHA_INTERACTION_MESSAGE ? null : current));
    },
  });

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (report({ email: validateEmail(email) })) {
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
    // Supabase Auth requires a Turnstile token for a reset email (ADR 0017).
    // Without one nothing can be sent, so this is the one outcome that
    // doesn't end on the confirmation: the form says so and stays.
    const captchaToken = await captcha.waitForToken();
    if (captchaToken === null) {
      // Ask the widget again, so the next submit has a chance.
      captcha.reset();
      setIsSubmitting(false);
      setSubmitError(CAPTCHA_FAILED_MESSAGE);
      return;
    }
    // A try/catch here, not just checking the returned `error`: Supabase's
    // own client re-throws (rather than resolving to `{ error }`) for
    // anything it doesn't recognize as a structured AuthError — a raw
    // network failure, for instance. Without this, that case would leave
    // the button stuck on "Sending…" forever instead of reaching the same
    // determinate confirmation state every other outcome already does.
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
        captchaToken,
      });
      if (error) {
        console.error("[forgot-password]", error.message);
      }
    } catch (error) {
      console.error("[forgot-password]", error);
    }
    captcha.reset();
    setIsSubmitting(false);
    setSubmitted(true);
  }

  if (submitted) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <p className="text-body text-ink">
          If an account exists for that email, we&apos;ve sent a link to reset the password.
        </p>
        <Link href="/sign-in" className={textLinkClassName()}>
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-3">
      <FormField
        id="forgot-password-email"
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
      {captcha.widget}
      {submitError ? (
        <p role="alert" className="text-meta text-signal">
          {submitError}
        </p>
      ) : null}
      <Button type="submit" variant="primary" isLoading={isSubmitting}>
        {isSubmitting ? "Sending…" : "Send reset link"}
      </Button>
      <p className="text-center text-meta text-muted">
        <Link href="/sign-in" className={textLinkClassName({ inline: true })}>
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
