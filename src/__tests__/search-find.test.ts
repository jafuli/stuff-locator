import { describe, expect, it } from "vitest";
import {
  agreedTopOf,
  findResults,
  lexicalDocumentOf,
  searchDocumentOf,
  SHORTLIST_SIZE,
  type FindItem,
} from "@/lib/search/find";

// find.ts is the step the Stuff screen and npm run eval:search share; these
// pin the rules both rely on (the screen's own tests cover the rendering).

const items: FindItem[] = [
  { id: "a", name: "Box of cables", places: ["Office", "Drawer 2"], detail: "original packaging" },
  { id: "b", name: "Box of photos", places: ["Attic"] },
  { id: "c", name: "Box of tools", places: ["Garage"] },
  { id: "d", name: "Box of lights", places: ["Attic", "Green crate"] },
  { id: "e", name: "Box of games", places: ["Living room"] },
  { id: "f", name: "Box of seeds", places: ["Garden shed"] },
  { id: "g", name: "Passport", places: ["Bedroom", "Filing box"], detail: "with the birth certificates" },
];

describe("find", () => {
  it("embeds the bare name and name · places · detail", () => {
    expect(searchDocumentOf(items[0])).toEqual({
      id: "a",
      name: "Box of cables",
      enriched: "Box of cables · Office Drawer 2 · original packaging",
    });
  });

  it("matches letters against name, detail and every place", () => {
    expect(lexicalDocumentOf(items[6])).toEqual({
      id: "g",
      name: "Passport",
      detail: "with the birth certificates",
      places: ["Bedroom", "Filing box"],
    });
  });

  it("shows the whole lexical list while the model hasn't answered", () => {
    const rows = findResults(items, "box", null);
    expect(rows).toHaveLength(7);
    expect(rows.every((row) => !row.semantic)).toBe(true);
  });

  it("cuts the fused list to the shortlist once the model has answered, lexical hits included", () => {
    const semanticOrder = ["g", "f", "e", "d", "c", "b", "a"];
    const rows = findResults(items, "box", semanticOrder);
    expect(rows).toHaveLength(SHORTLIST_SIZE);
    expect(rows.every((row) => row.semantic)).toBe(true);
  });

  it("lets the model reach an item no letters match", () => {
    const rows = findResults(items, "travel documents", ["g", "a"]);
    expect(rows.map((row) => [row.id, row.lexicalTier])).toEqual([
      ["g", null],
      ["a", null],
    ]);
  });

  it("agrees on a top item only when both representations pick it", () => {
    expect(agreedTopOf({ nameTop: "g", enrichedTop: "g" })).toBe("g");
    expect(agreedTopOf({ nameTop: "g", enrichedTop: "a" })).toBeNull();
    expect(agreedTopOf({ nameTop: null, enrichedTop: null })).toBeNull();
  });
});
