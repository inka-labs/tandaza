// House rules a type-checker cannot see, checked by reading the source. Each is in the guide
// (web/README.md); each has been broken at least once by a page that still passed its own tests.

import { describe, expect, it } from "vitest";

const read = (files: Record<string, unknown>) =>
  Object.entries(files as Record<string, string>)
    .filter(([path]) => !/\.test\.tsx?$/.test(path))
    .map(([path, text]) => ({ path: path.replace(/^\/src\//, ""), lines: text.split("\n") }));

const areas = read(
  import.meta.glob("/src/features/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }),
);
const shared = read(
  import.meta.glob("/src/{ui,app}/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }),
);

/** Every line in `files` that matches, as "path:line  text", so a failure says where to look. */
function found(
  files: typeof areas,
  pattern: RegExp,
  allowed: (lines: string[], at: number) => boolean = () => false,
) {
  return files.flatMap(({ path, lines }) =>
    lines.flatMap((line, at) =>
      pattern.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line) && !allowed(lines, at)
        ? [`${path}:${at + 1}  ${line.trim()}`]
        : [],
    ),
  );
}

describe("house rules, read from the source", () => {
  it("finds the areas to read", () => {
    expect(areas.length).toBeGreaterThan(40);
    expect(shared.length).toBeGreaterThan(10);
  });

  it("nothing is refreshed by hand: a page asks again only behind Try again", () => {
    // After a change, saved or refused, the app asks again for what is on screen (app/queryClient.ts).
    expect(found(areas, /invalidateQueries|useQueryClient|setQueryData/)).toEqual([]);
    const behindTryAgain = (lines: string[], at: number) =>
      lines.slice(Math.max(0, at - 3), at + 4).some((near) => /onRetry|Try again/.test(near));
    expect(found(areas, /\brefetch\(/, behindTryAgain)).toEqual([]);
  });

  it("nothing is cut short with an ellipsis", () => {
    expect(found([...areas, ...shared], /\b(truncate|line-clamp-\w+|text-ellipsis)\b/)).toEqual([]);
  });

  it("a page builds no link, refusal or alert of its own", () => {
    // <TextLink>, <SerialLink> or <LinkButton>; <Refusal>, <Problem> or the top of a <Form>.
    expect(found(areas, /<Link\b|<NavLink\b/)).toEqual([]);
    expect(found(areas, /role="alert"/)).toEqual([]);
  });

  it("no page reads a sign or writes one", () => {
    // How a balance stands is the API's `standing`; which way a correction goes is its `direction`.
    expect(found(areas, /startsWith\(["'`]-["'`]\)|["'`]-["'`]\s*\+|`-\$\{/)).toEqual([]);
  });

  it("no page does arithmetic on what the API sent", () => {
    // An index out of a field's path (lines.0.quantity) is the one number a page may make.
    const anIndex = (lines: string[], at: number) => /\[Number\((place|match)\[1\]\)\]/.test(lines[at] ?? "");
    expect(found(areas, /\bNumber\(|parseFloat|parseInt|\.toFixed\(|\bMath\./, anIndex)).toEqual([]);
  });
});
