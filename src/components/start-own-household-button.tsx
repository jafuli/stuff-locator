"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { triggerHouseholdBootstrap } from "@/lib/household-bootstrap-client";
import { STUFF_PATH } from "@/lib/routes";

/**
 * "Start your own household" for a signed-in visitor with no household:
 * someone who just signed up through an invite they couldn't use. This
 * click is the only thing that creates their household (POST
 * /api/household/bootstrap); a refused join never does it on its own.
 * Then the Stuff screen, which opens on guided onboarding for a new
 * household.
 */
export function StartOwnHouseholdButton({ label }: { label: string }) {
  const router = useRouter();
  const [isStarting, setIsStarting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start() {
    setIsStarting(true);
    setFailed(false);
    const ok = await triggerHouseholdBootstrap();
    if (!ok) {
      setIsStarting(false);
      setFailed(true);
      return;
    }
    router.push(STUFF_PATH);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <Button variant="primary" className="w-fit" isLoading={isStarting} onClick={() => void start()}>
        {label}
      </Button>
      {failed ? (
        <p role="alert" className="text-meta text-signal">
          Couldn&apos;t set up your household. Check your connection and try again.
        </p>
      ) : null}
    </div>
  );
}
