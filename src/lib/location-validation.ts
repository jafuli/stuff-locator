// Pure client-side validation for the place fields in Browse
// ("+ Add a place here", Rename, and Move into…'s destination) — no React,
// no writes. Mirrors
// stash-validation.ts's shape: small functions that return
// `string | undefined`.

import { PLACE_NAME_SEPARATOR_MESSAGE, PATH_SEPARATOR } from "@/lib/limit-errors";
import type { PathChip } from "@/lib/location-path-picker";

export function validatePlaceName(name: string): string | undefined {
  if (name.trim() === "") {
    return "Enter a name for this place.";
  }
  if (name.includes(PATH_SEPARATOR)) {
    return PLACE_NAME_SEPARATOR_MESSAGE;
  }
  return undefined;
}

/**
 * Move into…'s destination: a place must be picked, and nothing may be left
 * typed-but-unpicked (the same rule as Stash's location). The picker is
 * pick-only, so there is no name to explain: text with "›" in it is just
 * a path that wasn't picked.
 */
export function validateMoveDestination(chips: readonly PathChip[], pendingText: string): string | undefined {
  if (chips.length === 0 || pendingText.trim() !== "") {
    return "Choose an existing place to move it into.";
  }
  return undefined;
}
