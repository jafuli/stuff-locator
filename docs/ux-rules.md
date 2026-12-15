# UX rules

How the app behaves for the person using it: errors, buttons, text they
type, focus, what gets announced. These rules hold on every screen, so a new
screen or a change to an old one keeps them without anyone having to
remember.

- **The wireframes** (`docs/stuff-locator-wireframes/`) decide *what* each
  screen does.
- **The design system** (CLAUDE.md, "Visual design") decides how it *looks*.
- **This file** decides how it *behaves*.
- **ADRs** record decisions that had alternatives. A rule here links to its
  ADR when there is one.

Each rule has a **why** and says what **enforces** it. "Review only" means no
test pins the rule yet, so a change can break it without CI noticing. Those
are the ones to check by hand.

Breaking a rule on purpose is allowed, but it has to be written down: change
the rule here in the same PR and say so in the PR description. Don't add a
quiet exception in a component.

## Forms and errors

### 1. A field's error appears only after a submit

Nothing is marked wrong while the person is still typing. Pressing the
submit button (or Enter) is what checks the form.

- **Why:** An error while you're halfway through typing tells you something
  you already know, and makes the form feel like it's grading you.
- **Where:** `useFieldErrors` (`src/components/use-field-errors.ts`) and the
  `validate*` functions in `src/lib/*-validation.ts`, which run in each
  form's submit handler.
- **Enforced by:** each form's tests, e.g. `stash-form.test.tsx`
  ("submitting with nothing shows both specific inline errors").

### 2. A field's error clears as soon as that field changes

Only that field's error, and right away: the person doesn't have to submit
again to see it go. Editing one field doesn't clear another field's error
("Passwords don't match" stays under Confirm while Password is edited).

- **Why:** A stale "Choose a location" next to a "Goes in Garage" hint
  contradicts what's on screen. The error was about the old value.
- **Where:** `useFieldErrors().clear(field)`. The single-field forms
  ("+ Add a place here", Rename, the name editor) clear their own error in
  `onChange`.
- **Enforced by:** "the error clears as soon as…" tests in
  `stash-form.test.tsx`, `add-place-here.test.tsx`, `place-manager.test.tsx`,
  `display-name-editor.test.tsx`, and the auth form tests.

### 3. A form-level error stays until the next submit

A failed save (a limit, a duplicate, a network error) shows its message
under the buttons. It isn't about one field, so editing a field doesn't
clear it. The next submit replaces it.

- **Why:** It describes what happened on the last try. It's still true
  until there's a new try.
- **Where:** each form's own `submitError` / `error` state.
- **Enforced by:** review only.

### 4. A failed submit moves focus to the first invalid field

The fields are checked in on-screen order.

- **Why:** Focus left on the submit button makes a keyboard or screen-reader
  user hunt for the problem. The field is already `aria-invalid` and
  described by its error when it gets focus, so the message is read out.
- **Where:** `useFieldErrors().report()`, `firstInvalidField`
  (`src/lib/form-errors.ts`).
- **Enforced by:** form tests that check `document.activeElement` after a
  failed submit.
- **Known gap:** "+ Add a place here" and Rename don't use the hook. When
  their button is clicked (not Enter in the field), focus stays on the
  button.

### 5. An error is tied to its field

The message sits under the field. The field gets `aria-invalid` and
`aria-describedby` pointing at the message, and the message has
`role="alert"`.

- **Why:** A screen reader reads the error with the field, not as a stray
  paragraph somewhere on the page.
- **Where:** `FormField` (`src/components/ui/form-field.tsx`); the place
  picker takes `describedBy`.
- **Enforced by:** form tests that check `aria-describedby`; axe in e2e.

### 6. Every message says what to do

"Choose a location for this item.", not "Invalid location". Limit messages
say what's full and how to make room. Errors from the database are mapped
to that kind of copy (`friendlyRpcError`). Only an unknown error falls
through as the database's own text.

- **Why:** The person needs to know the fix, not the category of failure.
- **Where:** `src/lib/limit-errors.ts` holds every limit and constraint
  message in one place, so the screens can't drift apart.
- **Enforced by:** `limit-errors.test.ts`.

## Buttons and blocked actions

### 7. A submit button is disabled only while its save is running

Never because the form is empty or invalid. Pressing it with something
missing is what shows the error (rule 1).

- **Why:** A disabled button doesn't say why. The person is left guessing
  which field is wrong, and a screen reader often skips a disabled button
  entirely.
- **Where:** `Button`'s `isLoading`, plus `disabled={isSaving}`-style flags.
- **Enforced by:** review only.
- **Known gap:** "Move into…" disables Move until a place is picked. PR #98
  fixes it.

### 8. Nothing is blocked without a visible reason

When an action can't happen, the reason is on screen where the action
would be:

- at a limit, a note stands where "+ New" or "+ Add a place here" would be;
- a "Move into…" destination that's too deep is listed, greyed, with
  "Limit reached";
- Delete on a place that isn't empty opens a dialog that says what's still
  inside, rather than a disabled menu item.

- **Why:** The same as rule 7. A missing or greyed control with no
  explanation looks like a bug.
- **Where:** `CreateBlocked` and `addPlaceLimit` in
  `src/lib/location-path-picker.ts`, `DeleteDialog` in `place-manager.tsx`.
  ADR 0015.
- **Enforced by:** `location-path-picker-limits.test.tsx`,
  `place-manager.test.tsx`, `e2e/household-limits.spec.ts`.

### 9. Destructive actions ask first, and use `signal`

Delete asks for confirmation in a dialog. The destructive button and error
text use the `signal` color, as text or a small marker, never a big fill.

- **Why:** There's no undo. `signal` is the one accent, so it means "look
  here" (CLAUDE.md, "Visual design").
- **Enforced by:** `place-manager.test.tsx`, `item-delete-button.test.tsx`.

## Text people type

### 10. What someone typed is never silently dropped or rewritten

- Text left in the place picker that never became a place is an error, not
  ignored. Otherwise the item would land somewhere other than what was
  typed.
- A failed save leaves every field exactly as typed, so the person can just
  try again.
- Names aren't changed to fit a rule. A "›" in a place name is refused with
  a message, not stripped.
- The one exception is whitespace: names are trimmed and runs of spaces
  collapsed (`normalizePlaceName`).

- **Why:** The app is only useful if what you stashed is where you said it
  is.
- **Where:** `validateLocationPath` (`src/lib/stash-validation.ts`),
  ADR 0010.
- **Enforced by:** `stash-validation.test.ts`, `stash-form.test.tsx`.

### 11. Length limits are enforced as you type, with a counter near the end

Fields stop at their limit (`maxLength`), and a counter appears in the last
few characters. The database's CHECKs are the backstop, not the first line.

- **Why:** Better to see the limit coming than to have a save refused.
- **Where:** `TEXT_LIMITS` (`src/lib/limits.ts`), `CharacterCounter`.
  ADR 0015.
- **Enforced by:** `location-path-picker-limits.test.tsx`,
  `character-counter.test.tsx`.

## The place picker

### 12. Enter in the picker only picks, it never submits the form

With a row highlighted, Enter picks it. With nothing to pick, Enter does
nothing.

- **Why:** Typing a place and pressing Enter has to mean "this place". If it
  submitted half a path, the item would land in the wrong place.
- **Where:** `handleKeyDown` in `src/components/location-path-picker.tsx`.
- **Enforced by:** `location-path-picker.test.tsx` ("Enter chooses the first
  option"), `location-path-picker-limits.test.tsx` ("Enter on a limited field
  adds nothing").

### 13. Places are found by any part of their full path

Typing "red" reaches `Garage › Closet › Toolbox › Red box`. An existing
name, in any case, is offered as "already here" instead of "+ New", so
duplicates can't be made by accident.

- **Why:** Without it, "garage", "Garage" and "the garage" become three
  places and browsing quietly stops working. ADR 0010.
- **Enforced by:** `location-path-picker-logic.test.ts`.

## Focus and dialogs

### 14. Focus always lands somewhere sensible

- A dialog moves focus into itself when it opens and traps Tab inside.
  Escape closes it.
- When something closes or disappears, focus goes back to whatever opened
  it. If that's gone (a menu item), it goes to the nearest control that
  still exists (the ⋯ button).
- After a save replaces a form with its confirmation, focus moves to the
  confirmation.

- **Why:** Focus that falls to `<body>` sends keyboard and screen-reader
  users back to the top of the page.
- **Where:** `Dialog` (`src/components/ui/dialog.tsx`),
  `place-manager.tsx`, `stash-form.tsx`.
- **Enforced by:** `place-manager.test.tsx`, `stash-form.test.tsx`, e2e.

### 15. A dialog opens fresh

Nothing from the last time it was open (a picked destination, an old error)
is still there.

- **Why:** A leftover error on a dialog you just opened describes something
  you didn't do.
- **Where:** dialogs are mounted only while open.
- **Enforced by:** `place-manager.test.tsx` ("reopening the dialog starts
  fresh", PR #98).

### 16. Every control has a visible focus ring

The 2px `focus` outline with a 2px offset, through the `focus-ring`
utility.

- **Enforced by:** `src/__tests__/focus-ring.test.ts` (see CLAUDE.md,
  "Visual design").

## Announcements

### 17. Changes that don't move focus are announced

Adding or removing a chip, "Added Passport" after a save, the limit notes
filling in. These go through a live region that's always mounted and
starts empty, then fills in.

- **Why:** A screen-reader user otherwise doesn't know the change happened.
  A region that arrives already holding its text often isn't read out.
- **Where:** the `aria-live` / `role="status"` paragraphs in
  `location-path-picker.tsx` and `stash-form.tsx`.
- **Enforced by:** review only.

## Honesty in results

### 18. Find never claims more than it knows

- Results are a ranked list, never a single answer.
- A row found by meaning alone says "≈ matched on meaning".
- CLOSEST only marks a top row that also matched the words, or where both
  representations agree.
- While the model may still answer, the empty state is "Still looking",
  not "No matches".

- **Why:** Semantic search is sometimes wrong, and a confident wrong answer
  sends someone to the wrong drawer. ADR 0012.
- **Enforced by:** `search-result-states.test.ts`, `search-rank.test.ts`,
  `stuff-search-results-semantic.test.tsx`.

## Bot checks

### 19. The bot check never blocks a submit on its own

Every auth form carries Cloudflare Turnstile (ADR 0017), invisible unless
Cloudflare needs the visitor to act. Its submit button stays enabled while
the check runs: submitting early waits for the token as part of the save
("Signing in…"). If no token comes (the widget errored, or never answered
within 15 seconds), the form says so with its other submit errors
("Couldn't confirm you're not a bot. Try again, or reload the page.") and
asks the widget again. Typed fields are kept.

If the widget is showing its checkbox and waiting for the visitor, waiting
would spin until they found it. So a submit then says so at once, as a
form-level error and with no spinner ("Tick the box above to confirm you're
not a bot."), and nothing is sent. Ticking the box clears that message, the
one exception to rule 3, because the message describes the box rather than
the submit.

- **Why:** rule 7 (a button disabled only while saving) and rule 8 (nothing
  blocked without a visible reason). A silently disabled button while a
  hidden widget works would break both.
- **Where:** `useCaptcha` (`src/components/turnstile.tsx`), used by
  `sign-in-form.tsx`, `sign-up-form.tsx`, `forgot-password-form.tsx` and
  `demo-start.tsx`.
- **Enforced by:** `turnstile.test.tsx`, `forgot-password-form.test.tsx`,
  `sign-in-form.test.tsx`.

## Adding a rule

When a review or a bug turns up a behaviour that should hold everywhere,
add it here: the rule, why, where it lives, and what enforces it. If
nothing enforces it yet, write "review only", and consider a test. Number
new rules at the end, so links to existing ones keep working.
