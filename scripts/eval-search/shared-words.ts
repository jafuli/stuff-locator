// "Does this query share a word with that item?" for the eval fixture. Errs
// towards saying yes: a query flagged here is merely left out of the strict
// subset, while a missed overlap would let a letter match pass for a meaning
// match in the numbers.
//
// Words are runs of letters and digits, lower-cased. Function words ("the",
// "for", "can", "something", ...) don't count, or every query would overlap
// with every note. Two words are shared if their stems are equal, or one
// stem of 4+ letters starts the other word, so "sleep" ~ "sleeping",
// "papers" ~ "paperwork", "tools" ~ "Toolbox".

const FUNCTION_WORDS = new Set(
  (
    "a an the and or but of for to in on at by with from into onto out up " +
    "is are be was i you we it its my our your his her their them they " +
    "can do does how where what when which who something stuff thing things some one"
  ).split(" "),
);

const SUFFIXES = ["ing", "ed", "es", "er", "s"];

export function contentWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? [])
    .map((word) => word.replace(/'s$/, ""))
    .filter((word) => !FUNCTION_WORDS.has(word));
}

export function stem(word: string): string {
  for (const suffix of SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
      return word.slice(0, -suffix.length);
    }
  }
  return word;
}

export function sameWord(a: string, b: string): boolean {
  const stemA = stem(a);
  const stemB = stem(b);
  return stemA === stemB || (stemA.length >= 4 && b.startsWith(stemA)) || (stemB.length >= 4 && a.startsWith(stemB));
}

/** Every "query word ~ item word" pair the two texts share. Empty means they share nothing. */
export function sharedWords(query: string, itemText: string): string[] {
  const itemWords = contentWords(itemText);
  return contentWords(query).flatMap((q) => itemWords.filter((w) => sameWord(q, w)).map((w) => `${q}~${w}`));
}
