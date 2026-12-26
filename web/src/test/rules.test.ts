// House rules a type-checker cannot see, checked by reading the source. Each is in the guide
// (web/README.md); each has been broken at least once by a page that still passed its own tests.
//
// This is a net, not a proof: it catches the ways these rules have actually been broken, and code
// written to slip past a pattern will slip past it. A review still reads the page.

import { describe, expect, it } from "vitest";

interface Source {
  path: string;
  text: string;
  lines: string[];
}

const read = (files: Record<string, unknown>): Source[] =>
  Object.entries(files as Record<string, string>)
    .filter(([path]) => !/\.test\.tsx?$/.test(path))
    .map(([path, text]) => ({ path: path.replace(/^\/src\//, ""), text, lines: text.split("\n") }));

const areas = read(
  import.meta.glob("/src/features/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }),
);
const shared = read(
  import.meta.glob("/src/{ui,app}/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }),
);

const isComment = (line: string) => /^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line);

/** Every line in `files` that matches, as "path:line  text", so a failure says where to look. */
function found(
  files: Source[],
  pattern: RegExp,
  allowed: (lines: string[], at: number) => boolean = () => false,
) {
  return files.flatMap(({ path, lines }) =>
    lines.flatMap((line, at) =>
      pattern.test(line) && !isComment(line) && !allowed(lines, at)
        ? [`${path}:${at + 1}  ${line.trim()}`]
        : [],
    ),
  );
}

/** Every file whose whole text matches: for something that can run over several lines, like an import. */
function filesWith(files: Source[], pattern: RegExp) {
  return files.filter(({ text }) => pattern.test(text)).map(({ path }) => path);
}

describe("house rules, read from the source", () => {
  it("finds the areas to read", () => {
    expect(areas.length).toBeGreaterThan(40);
    expect(shared.length).toBeGreaterThan(10);
  });

  it("nothing is refreshed by hand: a page asks again only through the shared Try again", () => {
    // A refetch is what a block's onRetry does, on that line or in the few lines of its handler.
    const inRetry = (lines: string[], at: number) =>
      lines.slice(Math.max(0, at - 3), at + 1).some((near) => /\bonRetry\b/.test(near));
    expect([
      // After a change, saved or refused, the app asks again for what is on screen (app/queryClient.ts).
      ...found(areas, /invalidateQueries|useQueryClient|setQueryData/),
      ...found(areas, /location\.reload\s*\(/),
      ...found(areas, /\brefetch\s*\(/, inRetry),
      // And the button is the block's: <Problem> draws it, and leaves it out after a refusal.
      ...found(areas, /^\s*Try again\s*$|>\s*Try again\s*</),
    ]).toEqual([]);
  });

  it("nothing is cut short with an ellipsis", () => {
    // In a string that could be a list of classes: no capital letter in it, as a sentence would have.
    const cut =
      /["'`][^"'`A-Z]*(\b(truncate|line-clamp-[\w-]+|text-ellipsis)\b|text-overflow)[^"'`A-Z]*["'`]/;
    expect(found([...areas, ...shared], cut)).toEqual([]);
  });

  it("a page builds no link, refusal or alert of its own", () => {
    expect([
      // <TextLink>, <SerialLink> or <LinkButton>, never the router's own link or a bare anchor.
      ...filesWith(areas, /import\s*\{[^}]*\b(Link|NavLink)\b[^}]*\}\s*from\s*["']react-router/),
      ...found(areas, /<(Link|NavLink)\b|<a\s/),
      // <Refusal>, <Problem> or the top of a <Form>.
      ...found(areas, /role="alert"|aria-live=/),
    ]).toEqual([]);
  });

  it("no page reads a sign or writes one", () => {
    // How a balance stands is the API's `standing`; which way a correction goes is its `direction`.
    const reads =
      /startsWith\(["'`]-["'`]\)|charAt\(0\)\s*[!=]==?\s*["'`]-|\[0\]\s*[!=]==?\s*["'`]-|\.at\(0\)\s*[!=]==?\s*["'`]-|\/\^-/;
    // A minus put in front of a value: "-" + quantity, or a template that starts with one. (A "-"
    // between two values, as in a date built by hand, has a + before it and is not this.)
    const writes = /(^|[=(:?,{[]|\breturn)\s*["'`]-["'`]\s*\+|`-\$\{/;
    expect([...found(areas, reads), ...found(areas, writes)]).toEqual([]);
  });

  it("no page does arithmetic on what the API sent", () => {
    // An index out of a field's path (lines.0.quantity) is the one number a page may make.
    const anIndex = (lines: string[], at: number) => /\[Number\((place|match)\[1\]\)\]/.test(lines[at] ?? "");
    expect(found(areas, /\bNumber\(|parseFloat|parseInt|\.toFixed\(|\bMath\./, anIndex)).toEqual([]);
  });
});
