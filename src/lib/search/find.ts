import type { LexicalDocument } from "./lexical";
import { lexicalRank } from "./lexical";
import type { FusedResult, ItemTexts, SemanticRanking } from "./rank";
import { enrichedText, fuseRankings } from "./rank";

// Find from end to end, minus the model: what is embedded per item, and how
// the two rankings become the rows the Stuff screen shows. Pure, so that the
// screen (stuff-search-results.tsx) and the offline eval
// (npm run eval:search) run the very same steps.

/**
 * How many results the fused list shows once the model is ready. A rank
 * cut-off, never a score one: the household is ~20-50 items, so the best
 * handful is what the person can recognise at a glance. It applies to the
 * fused list as a whole; lexical hits get no exemption. Without the model the
 * lexical list is shown whole, since every row in it has a visible reason.
 */
export const SHORTLIST_SIZE = 5;

/** What Find knows about one item: its name, its detail and the places on its path. */
export interface FindItem {
  id: string;
  name: string;
  detail?: string;
  /** Place names on the item's path, outermost first ("Garage", "Closet", "Toolbox"). */
  places: readonly string[];
}

/** The two strings embedded for an item (bare name, and name · places · detail). */
export function searchDocumentOf(item: FindItem): ItemTexts & { id: string } {
  return { id: item.id, name: item.name, enriched: enrichedText(item, item.places) };
}

/** What the letters are matched against: name, detail and every place on the path. */
export function lexicalDocumentOf(item: FindItem): LexicalDocument {
  return { id: item.id, name: item.name, detail: item.detail, places: item.places };
}

/**
 * The rows Find shows for a non-empty query: the lexical ranking fused with
 * the model's order by reciprocal rank fusion, cut to SHORTLIST_SIZE once the
 * model has answered; the whole lexical ranking while it hasn't
 * (`semanticOrder` null).
 *
 * `items` in the page's order (newest first), which breaks every tie.
 */
export function findResults(
  items: readonly FindItem[],
  query: string,
  semanticOrder: readonly string[] | null,
): FusedResult[] {
  return fuseRankings(
    items.map((item) => item.id),
    lexicalRank(items.map(lexicalDocumentOf), query),
    semanticOrder,
    { limit: semanticOrder === null ? undefined : SHORTLIST_SIZE },
  );
}

/**
 * The item both representations rank first, or null when they disagree: the
 * agreement signal the CLOSEST marker uses instead of a score (result-states.ts).
 */
export function agreedTopOf(ranking: Pick<SemanticRanking, "nameTop" | "enrichedTop">): string | null {
  return ranking.nameTop !== null && ranking.nameTop === ranking.enrichedTop ? ranking.nameTop : null;
}
