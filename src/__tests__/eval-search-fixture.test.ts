import { describe, expect, it } from "vitest";
import { ITEMS, QUERIES, QUERIES_SHARING_A_WORD, placesOf } from "../../scripts/eval-search/fixture";
import { sameWord, sharedWords } from "../../scripts/eval-search/shared-words";

// The Find eval (npm run eval:search) is only as honest as its fixture. These
// checks hold the fixture to what the eval claims about it.

function wantedItems(query: (typeof QUERIES)[number]) {
  return query.want.map((name) => {
    const item = ITEMS.find((candidate) => candidate.name === name);
    if (!item) {
      throw new Error(`"${query.q}" wants "${name}", which is not a fixture item`);
    }
    return item;
  });
}

function overlapsOf(query: (typeof QUERIES)[number]): string[] {
  return wantedItems(query).flatMap((item) =>
    sharedWords(query.q, `${item.name} ${placesOf(item).join(" ")} ${item.note}`),
  );
}

describe("eval-search fixture", () => {
  it("is the spike's size: 30 items, 20 queries", () => {
    expect(ITEMS).toHaveLength(30);
    expect(QUERIES).toHaveLength(20);
  });

  it("has unique item names and queries, and every wanted item exists", () => {
    expect(new Set(ITEMS.map((item) => item.name)).size).toBe(ITEMS.length);
    expect(new Set(QUERIES.map((query) => query.q)).size).toBe(QUERIES.length);
    for (const query of QUERIES) {
      expect(query.want.length).toBeGreaterThan(0);
      expect(() => wantedItems(query)).not.toThrow();
    }
  });

  it("strict queries share no word or stem with any accepted item's name, places or note", () => {
    const strict = QUERIES.filter((query) => !QUERIES_SHARING_A_WORD.includes(query.q));
    expect(strict).toHaveLength(14);
    for (const query of strict) {
      expect({ query: query.q, overlaps: overlapsOf(query) }).toEqual({ query: query.q, overlaps: [] });
    }
  });

  it("the queries pinned as sharing a word really do, and they are all fixture queries", () => {
    for (const q of QUERIES_SHARING_A_WORD) {
      const query = QUERIES.find((candidate) => candidate.q === q);
      expect(query, q).toBeDefined();
      if (query) {
        expect(overlapsOf(query).length, q).toBeGreaterThan(0);
      }
    }
  });

  it("matches stems and word starts, not unrelated words", () => {
    expect(sameWord("sleep", "sleeping")).toBe(true);
    expect(sameWord("papers", "paperwork")).toBe(true);
    expect(sameWord("tools", "toolbox")).toBe(true);
    expect(sameWord("car", "car")).toBe(true);
    expect(sameWord("car", "cards")).toBe(false);
    expect(sameWord("travel", "certificates")).toBe(false);
    expect(sharedWords("where can I sleep outdoors", "the locked one")).toEqual([]);
  });

  it("splits a path into its places, outermost first", () => {
    expect(placesOf({ name: "x", path: "Garage › Closet › Toolbox › Red box", note: "" })).toEqual([
      "Garage",
      "Closet",
      "Toolbox",
      "Red box",
    ]);
  });
});
