"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SignInForm } from "@/components/sign-in-form";
import { SignUpForm } from "@/components/sign-up-form";
import { StartOwnHouseholdButton } from "@/components/start-own-household-button";
import { redeemInviteAndGetHouseholdName, type RedeemInviteResult } from "@/lib/redeem-invite-client";
import { inviteLandingView, type InviteLandingView, type JoinAction } from "@/lib/invite-landing";
import { readJoinFacts } from "@/lib/invite-status";
import { createClient } from "@/server/db/client";
import { Button, buttonClassName } from "@/components/ui/button";
import { textLinkClassName } from "@/components/ui/text-link";
import { STUFF_PATH } from "@/lib/routes";

export interface JoinInviteFlowProps {
  code: string;
  /** Resolved server-side from the session cookie: whether to redeem
   * immediately or show sign-up/sign-in first. */
  initiallySignedIn: boolean;
  /** What the server's invite_status check decided (src/lib/invite-landing.ts):
   * the join flow, or a message with no form. */
  initialView: InviteLandingView;
}

type RefusedView = Extract<InviteLandingView, { kind: "message" }>;

type AuthMode = "sign-up" | "sign-in";
type Stage =
  | { status: "authenticating" }
  | { status: "redeeming" }
  /** Redemption failed: re-reading the invite's status to say why. */
  | { status: "checking"; error: string }
  | { status: "success"; householdName: string | null }
  | { status: "refused"; view: RefusedView }
  | { status: "error"; message: string };

const JOIN_HEADING = "Join a household";
const LINK_CLASSES = buttonClassName("primary", "w-fit");

function initialStage(view: InviteLandingView, signedIn: boolean): Stage {
  if (view.kind === "message") {
    return { status: "refused", view };
  }
  return signedIn ? { status: "redeeming" } : { status: "authenticating" };
}

/** A finished redemption: joined, or off to find out why not. */
function stageAfterRedeem(result: RedeemInviteResult): Stage {
  return result.ok
    ? { status: "success", householdName: result.householdName }
    : { status: "checking", error: result.error };
}

function ActionControl({ action }: { action: JoinAction }) {
  if (action.kind === "start-household") {
    return <StartOwnHouseholdButton label={action.label} />;
  }
  return (
    <Link href={action.href} className={LINK_CLASSES}>
      {action.label}
    </Link>
  );
}

function Busy({ label }: { label: string }) {
  return (
    <div aria-busy="true" aria-live="polite" className="flex flex-col gap-2">
      <div
        className="h-control-height animate-pulse rounded-control border border-border-control bg-surface"
        aria-hidden="true"
      />
      <span className="sr-only">{label}</span>
    </div>
  );
}

/**
 * Owns the whole /join/[code] flow client-side, in one mounted component,
 * including the page's one heading, because the heading IS the message
 * when the invite can't be used ("This household is already full").
 *
 * The page has already checked the invite (invite_status, server-side), so
 * this only ever shows a sign-up/sign-in form for a live invite to a
 * household with room. Anything else arrives as `initialView` and renders
 * as a heading, a line and a way out, with no form.
 *
 * Redemption is the same for both entry points: a signed-in visitor
 * redeems directly (the effect below); a signed-out one redeems inside
 * SignUpForm/SignInForm's own submit, BEFORE any household bootstrap (see
 * their `invite` prop). If it fails anyway (the race: someone else joined
 * between the page's check and the submit), this reads invite_status
 * again and maps it through the same inviteLandingView, so the race shows
 * exactly what the page would have shown. No household is created at any
 * point here; only "Start your own household" does that, on click.
 *
 * Code in the URL: kept out of /sign-up and /sign-in entirely. Switching
 * between them is local state, so those pages never learn about invites.
 */
export function JoinInviteFlow({ code, initiallySignedIn, initialView }: JoinInviteFlowProps) {
  const [authMode, setAuthMode] = useState<AuthMode>("sign-up");
  const [stage, setStage] = useState<Stage>(() => initialStage(initialView, initiallySignedIn));
  const outcomeRef = useRef<HTMLElement | null>(null);
  const hasMounted = useRef(false);

  // When a client-side change replaces the form with an outcome, focus
  // moves to that outcome (docs/ux-rules.md rule 14), never to <body>. Not
  // on the first render: a page that loads with a message keeps normal
  // page-load focus.
  useEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true;
      return;
    }
    outcomeRef.current?.focus();
  }, [stage.status]);

  useEffect(() => {
    if (stage.status !== "redeeming") {
      return;
    }
    const cancelled = { current: false };

    void (async () => {
      const supabase = createClient();
      const result = await redeemInviteAndGetHouseholdName(supabase, code);
      if (!cancelled.current) {
        setStage(stageAfterRedeem(result));
      }
    })();

    return () => {
      cancelled.current = true;
    };
  }, [stage.status, code]);

  useEffect(() => {
    if (stage.status !== "checking") {
      return;
    }
    const redeemError = stage.error;
    const cancelled = { current: false };

    void (async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const facts = await readJoinFacts(supabase, code, user?.id ?? null);
      if (cancelled.current) {
        return;
      }
      const view = facts.ok ? inviteLandingView(facts.facts) : null;
      // Still "join" means the invite is fine and the failure was something
      // else (a dropped connection): offer to try again, never to give up.
      setStage(view?.kind === "message" ? { status: "refused", view } : { status: "error", message: redeemError });
    })();

    return () => {
      cancelled.current = true;
    };
  }, [stage, code]);

  function handleRedeemed(result: RedeemInviteResult) {
    setStage(stageAfterRedeem(result));
  }

  if (stage.status === "refused") {
    const { view } = stage;
    return (
      <>
        <h1
          ref={(node) => {
            outcomeRef.current = node;
          }}
          tabIndex={-1}
          className="text-display text-ink outline-none"
        >
          {view.title}
        </h1>
        {view.body ? <p className="text-body text-muted">{view.body}</p> : null}
        {view.action ? <ActionControl action={view.action} /> : null}
      </>
    );
  }

  return (
    <>
      <h1 className="text-display text-ink">{JOIN_HEADING}</h1>
      {renderStage()}
    </>
  );

  function renderStage() {
    switch (stage.status) {
      case "success":
        return (
          <div
            ref={(node) => {
              outcomeRef.current = node;
            }}
            role="status"
            tabIndex={-1}
            className="flex flex-col gap-3 rounded-panel border border-hairline bg-surface p-4 outline-none"
          >
            <p className="text-body text-ink">
              You&apos;ve joined{" "}
              <span className="font-medium wrap-anywhere">{stage.householdName ?? "the household"}</span>
            </p>
            <Link href={STUFF_PATH} className={LINK_CLASSES}>
              Go to Stuff Locator
            </Link>
          </div>
        );
      case "error":
        return (
          <div
            ref={(node) => {
              outcomeRef.current = node;
            }}
            role="alert"
            tabIndex={-1}
            className="flex flex-col gap-3 rounded-panel border border-hairline bg-surface p-4 outline-none"
          >
            <p className="text-title text-ink">Couldn&apos;t join this household</p>
            <p className="text-meta text-muted wrap-anywhere">{stage.message}</p>
            <Button
              variant="secondary"
              className="w-fit"
              onClick={() => {
                setStage({ status: "redeeming" });
              }}
            >
              Try again
            </Button>
          </div>
        );
      case "redeeming":
        return <Busy label="Joining the household…" />;
      case "checking":
        return <Busy label="Checking the invite…" />;
      case "authenticating":
        return (
          <div className="flex flex-col gap-3">
            {authMode === "sign-up" ? (
              <SignUpForm invite={{ code, onRedeemed: handleRedeemed }} />
            ) : (
              <SignInForm invite={{ code, onRedeemed: handleRedeemed }} />
            )}
            <button
              type="button"
              onClick={() => {
                setAuthMode(authMode === "sign-up" ? "sign-in" : "sign-up");
              }}
              className={textLinkClassName({ className: "justify-center" })}
            >
              {authMode === "sign-up" ? "Already have an account? Sign in" : "Don't have an account? Sign up"}
            </button>
          </div>
        );
    }
  }
}
