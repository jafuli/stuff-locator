// The Find eval's fixture: the August 2026 embedding spike's household and
// queries, copied verbatim from its harness (embedding-spike-v2.html, the
// standalone page behind the Notion Design Journal entry "Spike: can
// embeddings match two-word item names?"). Verbatim on purpose: the numbers
// it produces are comparable with the spike's, and the set was written before
// the app's ranking existed, so it can't have been tuned to it.
//
// Committed before the eval was ever run, and not to be edited to improve a
// result. A better set is a new fixture beside this one, not a change to it.
//
// Two departures from "every query shares no word with its target", both
// facts about the spike's set rather than choices made here:
//
// - A query may accept several items (`want`), and it counts as correct at the
//   rank of the first of them. "travel documents" is equally right as the
//   Passport or the Birth certificate.
// - Six of the twenty queries do share a word, or a stem, with an accepted
//   item's name, places or note (QUERIES_SHARING_A_WORD below, checked by
//   src/__tests__/eval-search-fixture.test.ts). The eval reports every metric
//   for all twenty and for the fourteen strict ones; only the strict figures
//   back a claim about "queries sharing no words with their target".

/** One item as the spike wrote it. `path` uses the app's " › " separator, outermost place first. */
export interface FixtureItem {
  name: string;
  path: string;
  note: string;
}

/** One query and the item names that count as a correct answer to it. */
export interface FixtureQuery {
  q: string;
  want: readonly string[];
}

// The spike's order is kept: Find breaks ties by input order (the app passes
// items newest first), so the order is part of the fixture.
export const ITEMS: readonly FixtureItem[] = [
  { name: "Passport", path: "Bedroom › Filing box", note: "with the birth certificates" },
  { name: "Birth certificate", path: "Bedroom › Filing box", note: "same folder as the passports" },
  { name: "Car insurance papers", path: "Office › Filing cabinet", note: "renewal every March" },
  { name: "Apartment lease", path: "Office › Filing cabinet", note: "signed copy, two year term" },
  { name: "Spare house keys", path: "Garage › Closet › Toolbox › Red box", note: "the locked one" },
  { name: "Car spare key", path: "Kitchen › Junk drawer", note: "black fob, needs a battery" },
  { name: "Camping tent", path: "Garage › High shelf", note: "green bag, sleeps four" },
  { name: "Sleeping bags", path: "Garage › High shelf", note: "two of them, rolled up" },
  { name: "Picnic blanket", path: "Garage › Closet › Bottom shelf", note: "waterproof backing" },
  { name: "Beach umbrella", path: "Garage › Behind the bikes", note: "big striped one" },
  { name: "Ski goggles", path: "Garage › Closet › Top shelf", note: "mirrored lenses" },
  { name: "Winter coats", path: "Bedroom › Under bed", note: "vacuum bags, out of season" },
  { name: "Snow chains", path: "Garage › Behind the bikes", note: "for the estate car" },
  { name: "Router box and cables", path: "Office › Drawer 2", note: "original packaging" },
  { name: "Extension cord", path: "Office › Drawer 2", note: "five metre, four sockets" },
  { name: "Spare phone charger", path: "Bedroom › Nightstand drawer", note: "USB-C, fast charge" },
  { name: "HDMI cables", path: "Office › Drawer 2", note: "three of them, various lengths" },
  { name: "Old phone", path: "Office › Drawer 3", note: "still has photos on it" },
  { name: "Allen keys", path: "Garage › Closet › Toolbox", note: "the fold-out set" },
  { name: "Drill and bits", path: "Garage › Closet › Bottom shelf", note: "orange case, charger inside" },
  { name: "Picture hooks and nails", path: "Garage › Closet › Toolbox", note: "small tin, assorted sizes" },
  { name: "Sewing kit", path: "Living room › Sideboard", note: "needles, thread, spare buttons" },
  { name: "Medicine box", path: "Bathroom › Top cabinet", note: "plasters, painkillers, antiseptic" },
  { name: "Thermometer", path: "Bathroom › Top cabinet", note: "digital, kept in the medicine box" },
  { name: "Christmas decorations", path: "Attic › Green crate", note: "lights are in the same crate" },
  { name: "Wrapping paper and candles", path: "Kitchen › Top shelf", note: "behind the cereal boxes" },
  { name: "Large suitcase", path: "Attic › By the window", note: "hard shell, grey" },
  { name: "Cabin bag", path: "Attic › By the window", note: "soft, four wheels" },
  { name: "Baby photos", path: "Attic › Blue box", note: "albums from the nineties" },
  { name: "Vinyl records", path: "Living room › Under the shelf", note: "dad's old collection" },
];

export const QUERIES: readonly FixtureQuery[] = [
  { q: "travel documents", want: ["Passport", "Birth certificate"] },
  { q: "rental agreement", want: ["Apartment lease"] },
  { q: "paperwork for the car", want: ["Car insurance papers"] },
  { q: "where can I sleep outdoors", want: ["Camping tent", "Sleeping bags"] },
  { q: "stuff for the snow", want: ["Ski goggles", "Winter coats", "Snow chains"] },
  { q: "shade for a hot day", want: ["Beach umbrella"] },
  { q: "something to sit on at the park", want: ["Picnic blanket"] },
  { q: "internet equipment", want: ["Router box and cables"] },
  { q: "power lead", want: ["Extension cord", "Spare phone charger"] },
  { q: "connect the tv", want: ["HDMI cables"] },
  { q: "tools for flat pack furniture", want: ["Allen keys"] },
  { q: "hanging a painting on the wall", want: ["Picture hooks and nails", "Drill and bits"] },
  { q: "fix a torn shirt", want: ["Sewing kit"] },
  { q: "first aid", want: ["Medicine box"] },
  { q: "how do I check for a fever", want: ["Thermometer", "Medicine box"] },
  { q: "holiday season stuff", want: ["Christmas decorations"] },
  { q: "getting a present ready", want: ["Wrapping paper and candles"] },
  { q: "luggage for a trip", want: ["Large suitcase", "Cabin bag"] },
  { q: "old memories", want: ["Baby photos", "Vinyl records"] },
  { q: "getting into the car", want: ["Car spare key"] },
];

/**
 * The spike's queries that share a word (or a stem, see shared-words.ts) with
 * an accepted item, and so are not "no shared words" queries. Pinned here and
 * checked by the fixture test, so the strict subset can't drift. Found by the
 * rule, before any eval ran:
 *
 * - "paperwork for the car": paperwork~papers, car (Car insurance papers)
 * - "where can I sleep outdoors": sleep~sleeps (Camping tent's note), sleep~sleeping (Sleeping bags)
 * - "stuff for the snow": snow (Snow chains)
 * - "tools for flat pack furniture": tools~Toolbox (Allen keys' place)
 * - "old memories": old (Vinyl records' note, "dad's old collection")
 * - "getting into the car": car (Car spare key)
 */
export const QUERIES_SHARING_A_WORD: readonly string[] = [
  "paperwork for the car",
  "where can I sleep outdoors",
  "stuff for the snow",
  "tools for flat pack furniture",
  "old memories",
  "getting into the car",
];

/** The place names on an item's path, outermost first: "Garage › Closet" -> ["Garage", "Closet"]. */
export function placesOf(item: FixtureItem): string[] {
  return item.path
    .split("›")
    .map((place) => place.trim())
    .filter((place) => place !== "");
}
