"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { StuffList, type StuffListEntry } from "@/components/stuff-list";
import { useStuffViews } from "@/components/stuff-views-shell";
import { EmptyState } from "@/components/ui/empty-state";
import { findResults, searchDocumentOf, type FindItem } from "@/lib/search/find";
import { emptyStateFor, meaningOnlyIds, showClosest } from "@/lib/search/result-states";
import { useIdlePrefetch } from "@/lib/search/use-idle-prefetch";
import { useSemanticSearch, type SearchDocument } from "@/lib/search/use-semantic-search";

export interface StuffSearchResultsProps {
  /** Every item's already-resolved entry (item + breadcrumb segments) — the page's full, unfiltered list. */
  entries: readonly StuffListEntry[];
  /** Forwarded to StuffList's zero-entries empty state — see its own doc comment. Never shown for the "no search matches" case, which is a different, unrelated empty state below. */
  emptyStateAction?: ReactNode;
}

/**
 * Ranks `entries` against the search query client-side — no network call for
 * the query, no URL param. The query and its field belong to the header both
 * views share (StuffViewsShell); this is only the list under it, used by the
 * Stuff screen always and by Browse while something is typed.
 *
 * Find degrades, it never blocks. The embedding model is warmed in the
 * background once this screen is idle, if it is already cached or the
 * connection reports 4g (useIdlePrefetch). Otherwise it starts on first focus
 * or keystroke, and never on Save-Data / 2g. Until it is ready, or if it
 * fails, the list is the plain case-insensitive substring filter. Once it is
 * ready the list is a ranked shortlist: substring hits first, then the
 * closest by meaning. See docs/adr/0012-client-side-embedding-search.md.
 *
 * A client component so typing can be interactive, but the item data itself
 * (entries) is still resolved server-side in page.tsx and passed down —
 * this component only ranks an already-computed list, it doesn't fetch.
 */
export function StuffSearchResults({ entries, emptyStateAction }: StuffSearchResultsProps) {
  const { query, registerIntent } = useStuffViews();

  // What Find knows about each item; the embedded strings and the letters
  // both come from this (src/lib/search/find.ts, shared with npm run eval:search).
  const findItems = useMemo<FindItem[]>(
    () =>
      entries.map(({ item, segments }) => ({
        id: item.id,
        name: item.name,
        detail: item.detail,
        places: segments.map((segment) => segment.name),
      })),
    [entries],
  );
  const documents = useMemo<SearchDocument[]>(() => findItems.map(searchDocumentOf), [findItems]);
  const { semantic, status, onIntent } = useSemanticSearch(documents, query);
  // Warm the model only when there is something to search: an empty household
  // (onboarding, or one that finished onboarding and deleted everything) has
  // nothing to rank, so a background download there would be pure cost.
  const hasItems = entries.length > 0;
  useIdlePrefetch(undefined, { enabled: hasItems });

  // Focus and keystrokes happen in the header's field: hand it this list's
  // "start the model" callback. Browse mounts this list on the first
  // keystroke, after that keystroke's intent already went nowhere, so a list
  // that mounts with a query starts the model itself.
  useEffect(() => {
    registerIntent(onIntent);
    return () => {
      registerIntent(null);
    };
  }, [registerIntent, onIntent]);
  // Only on mount: later keystrokes reach onIntent through the header.
  const checkedMountQuery = useRef(false);
  const hasQuery = query.trim() !== "";
  useEffect(() => {
    if (checkedMountQuery.current) {
      return;
    }
    checkedMountQuery.current = true;
    if (hasQuery) {
      onIntent();
    }
  }, [hasQuery, onIntent]);

  const isSearching = query.trim() !== "";
  const allIds = entries.map((entry) => entry.item.id);

  // Fused: reciprocal rank fusion of the lexical and semantic rankings, cut
  // to the shortlist, and just the lexical ranking (typo-tolerant) until the
  // model answers. The letters match the item's places too ("of" finds things
  // in Office), not only its name and detail; see lexical.ts.
  const results = isSearching ? findResults(findItems, query, semantic?.order ?? null) : [];
  const visibleIds: readonly string[] = isSearching ? results.map((result) => result.id) : allIds;

  const byId = new Map(entries.map((entry) => [entry.item.id, entry]));
  const visibleEntries = visibleIds.flatMap((id) => byId.get(id) ?? []);
  const resultCount = visibleEntries.length;
  const isRanked = isSearching && semantic !== null;
  const emptyState = emptyStateFor({ resultCount, status, query, hasSemanticAnswer: semantic !== null });
  const closestId =
    isSearching && showClosest(results.at(0), semantic?.agreedTop ?? null) ? results.at(0)?.id : undefined;

  // One message per state, so a polite live region only speaks when it
  // changes: while "still looking" the text stays put across keystrokes.
  let statusMessage = "";
  if (emptyState === "still-looking") {
    statusMessage = "Still looking by meaning";
  } else if (isSearching) {
    statusMessage = `${resultCount.toString()} ${resultCount === 1 ? "result" : "results"} found`;
  }

  return (
    <>
      {/*
        Narrowing the list (or swapping to the "No matches" empty state) is
        otherwise a silent DOM change — a screen reader user typing a query
        gets no signal that anything happened. This sr-only status announces
        the result count instead of the whole list, so it doesn't read out
        every item's text on each keystroke; role="status" + aria-live are
        both set (some assistive tech only picks up one or the other).
      */}
      <p aria-live="polite" role="status" className="sr-only">
        {statusMessage}
      </p>
      {/* The model takes a moment to arrive on first use; say so once, quietly
          and only to assistive tech, so the list getting smarter isn't a
          silent surprise. Only alongside letter matches: with none, the
          status above already says "Still looking". No role: it must not read
          as a second status. A background download nobody is searching
          during stays silent, and a skipped or failed model is deliberately
          not announced (falling back is the design, not an error). */}
      <p aria-live="polite" className="sr-only">
        {isSearching && status === "loading" && resultCount > 0
          ? "Loading smarter search. Showing basic matches for now."
          : ""}
      </p>

      {emptyState === "still-looking" ? (
        <EmptyState title="Still looking" description="Checking by meaning — this takes a moment the first time." />
      ) : emptyState === "no-matches" ? (
        <EmptyState title="No matches" description="Nothing matches that search. Try another word." />
      ) : (
        <>
          {/* Results are a ranked list, never a single answer: the section
              label says so. The first row is marked CLOSEST only when it has
              earned it (showClosest), and rows found by meaning alone say so.
              No score is ever shown. */}
          {isSearching ? <h2 className="text-section-label text-muted">Best matches</h2> : null}
          <StuffList
            entries={visibleEntries}
            linkLocationSegments
            emptyStateAction={emptyStateAction}
            closestId={closestId}
            meaningOnlyIds={isSearching ? meaningOnlyIds(results) : undefined}
          />
          {/* With the model ready the list never comes up empty, so this is
              what "that's all there is" looks like: the wireframe's closing
              line, not a "No matches" screen. */}
          {isRanked ? (
            <p className="text-center text-meta text-muted">
              Nothing else close. Try another word, or{" "}
              <Link href="/browse" className="rounded-tape underline focus-ring">
                browse by place
              </Link>
              .
            </p>
          ) : null}
        </>
      )}
    </>
  );
}
