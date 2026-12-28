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

// Each rule, as the patterns and exceptions it is checked with. Kept apart from the files they are run
// over, so the self-test below can feed them lines of its own.
const inRetry = (lines: string[], at: number) =>
  lines.slice(Math.max(0, at - 3), at + 1).some((near) => /\bonRetry\b/.test(near));
// An index out of a field's path (lines.0.quantity) is the one number a page may make.
const anIndex = (lines: string[], at: number) =>
  /Number\((place|match)\[1\]\s*(\?\?\s*[\w"']+|!)?\)|parseInt\((place|match)\[1\]/.test(lines[at] ?? "");

const RULES = {
  refresh: [
    // After a change, saved or refused, the app asks again for what is on screen (app/queryClient.ts).
    { pattern: /invalidateQueries|useQueryClient|setQueryData/ },
    { pattern: /location\.(reload|assign|replace)\s*\(|location\.href\s*=/ },
    { pattern: /\brefetch\s*\(/, allowed: inRetry },
    // And the button is the block's: <Problem> draws it, and leaves it out after a refusal.
    { pattern: /^\s*Try again\s*$|>\s*Try again\s*<|\{\s*["'`]Try again["'`]\s*\}/ },
  ],
  // In a string that could be a list of classes: no capital letter in it, as a sentence would have.
  cut: [
    {
      pattern: /["'`][^"'`A-Z]*(\b(truncate|line-clamp-[\w-]+|text-ellipsis)\b|text-overflow)[^"'`A-Z]*["'`]/,
    },
  ],
  link: [
    // <TextLink>, <SerialLink> or <LinkButton>, never the router's own link or a bare anchor.
    { pattern: /<(Link|NavLink)\b|<[A-Za-z]+\.(Link|NavLink)\b|<a(\s|$)/ },
    // <Refusal>, <Problem> or the top of a <Form>.
    { pattern: /role=\{?["'`]alert["'`]\}?|aria-live=/ },
  ],
  sign: [
    // How a balance stands is the API's `standing`; which way a correction goes is its `direction`.
    {
      pattern:
        /startsWith\(["'`]-["'`]\)|(charAt\(0\)|\[0\]|\.at\(0\)|\.slice\(0,\s*1\))\s*[!=]==?\s*["'`]-|\/\^-/,
    },
    // A minus put in front of a value: "-" + quantity, or a template that starts with one. (A "-"
    // between two values, as in a date built by hand, has a + before it and is not this.)
    { pattern: /(^|[=(:?,{[]|=>|&&|\|\||\breturn)\s*["'`]-["'`]\s*\+|`-\$\{/ },
  ],
  arithmetic: [{ pattern: /\bNumber\(|parseFloat|parseInt|\.toFixed\(|\bMath\./, allowed: anIndex }],
} satisfies Record<string, { pattern: RegExp; allowed?: (lines: string[], at: number) => boolean }[]>;

/** What a rule finds in some files: every line that breaks it, by file and line. */
const broken = (rule: keyof typeof RULES, files: Source[]) =>
  RULES[rule].flatMap((one) => found(files, one.pattern, "allowed" in one ? one.allowed : undefined));

/** Lines of made-up source, as a file of their own. */
const made = (...lines: string[]): Source[] => [{ path: "made.tsx", text: lines.join("\n"), lines }];

describe("house rules, read from the source", () => {
  it("finds the areas to read", () => {
    expect(areas.length).toBeGreaterThan(40);
    expect(shared.length).toBeGreaterThan(10);
  });

  it("nothing is refreshed by hand: a page asks again only through the shared Try again", () => {
    expect(broken("refresh", areas)).toEqual([]);
  });

  it("nothing is cut short with an ellipsis", () => {
    expect(broken("cut", [...areas, ...shared])).toEqual([]);
  });

  it("a page builds no link, refusal or alert of its own", () => {
    expect([
      ...filesWith(areas, /import\s*\{[^}]*\b(Link|NavLink)\b[^}]*\}\s*from\s*["']react-router/),
      ...filesWith(areas, /import\s*\*\s*as\s+\w+\s+from\s*["']react-router/),
      ...broken("link", areas),
    ]).toEqual([]);
  });

  it("no page reads a sign or writes one", () => {
    expect(broken("sign", areas)).toEqual([]);
  });

  it("no page does arithmetic on what the API sent", () => {
    expect(broken("arithmetic", areas)).toEqual([]);
  });
});

describe("the house rules themselves", () => {
  // Each line here has broken a rule, or is a way it could be: every one must be caught.
  const bad: [keyof typeof RULES, string][] = [
    ["refresh", "    void orders.refetch();"],
    ["refresh", "    void orders.refetch ();"],
    ["refresh", "  window.location.reload();"],
    ["refresh", "  window.location.href = window.location.href;"],
    ["refresh", "  location.assign(here);"],
    ["refresh", "        Try again"],
    ["refresh", '      <button>{"Try again"}</button>'],
    ["cut", '<p className="truncate">'],
    ["cut", 'cn("font-bold", "line-clamp-2")'],
    ["cut", '"[text-overflow:ellipsis]"'],
    ["link", '      <Link to="/x">x</Link>'],
    ["link", '      <R.Link to="/x">x</R.Link>'],
    ["link", "      <a"],
    ["link", '      <a href="/x">x</a>'],
    ["link", '<p role="alert">'],
    ["link", '<p role={"alert"}>'],
    ["link", '<p aria-live="polite">'],
    ["sign", 'const owed = value.startsWith("-");'],
    ["sign", 'const owed = value.charAt(0) === "-";'],
    ["sign", 'const owed = value[0] === "-";'],
    ["sign", 'const owed = value.slice(0, 1) === "-";'],
    ["sign", "const owed = /^-/.test(value);"],
    ["sign", 'const out = "-" + value;'],
    ["sign", 'const out = (value) => "-" + value;'],
    ["sign", 'const out = taking && "-" + value;'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a line of page source, fed to a rule as text.
    ["sign", "const out = `-${value}`;"],
    ["arithmetic", "const sum = Number(value) + 1;"],
    ["arithmetic", "const whole = parseFloat(value);"],
    ["arithmetic", "const shown = Math.abs(1);"],
  ];
  it.each(bad)("catches %s: %s", (rule, line) => {
    expect(broken(rule, made(line))).toHaveLength(1);
  });

  // Each line here is honest code a rule must leave alone.
  const good: [keyof typeof RULES, string][] = [
    ["refresh", "        onRetry={() => void orders.refetch()}"],
    ["cut", '"Names are never cut short: we do not Truncate them."'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a line of page source, fed to a rule as text.
    ["link", "      <TextLink to={`/customers/${id}`}>{name}</TextLink>"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a line of page source, fed to a rule as text.
    ["link", "      <SerialLink to={`/orders/${id}`}>{number}</SerialLink>"],
    ["sign", 'const day = year + "-" + month;'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a line of page source, fed to a rule as text.
    ["sign", "const label = `${code}-${n}`;"],
    ["arithmetic", "      const line = match ? sent[Number(match[1])] : undefined;"],
    ["arithmetic", "      const at = Number(match[1] ?? 0);"],
    ["arithmetic", '      const at = parseInt(place[1] ?? "0", 10);'],
    ["arithmetic", "// Math.abs is never used on a figure."],
  ];
  it.each(good)("leaves alone %s: %s", (rule, line) => {
    expect(broken(rule, made(line))).toEqual([]);
  });
});
