/**
 * The one quiet line that says "this isn't a real household" (ADR 0017),
 * above each (app) screen's own heading, during the wizard too. Rendered by
 * src/app/(app)/layout.tsx for a live demo session only.
 *
 * Small muted text on purpose (CLAUDE.md, Visual design): not a heading
 * (each screen keeps its one display heading), no label tape (tape is for
 * locations only), and no signal colour (that's for Closest match,
 * destructive actions and errors).
 */
export function DemoMarker() {
  return <p className="px-gutter pt-4 text-meta text-muted">Demo household</p>;
}
