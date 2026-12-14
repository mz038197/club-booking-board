import { parseArgs } from "node:util";
import { FAKE_TEACHERS } from "../../src/server/router-gateway/fake";

export type FakeTeacherName = keyof typeof FAKE_TEACHERS;
export type Theme = "light" | "dark";

export type ScreenshotOptions = {
  /** The app's origin, with no trailing slash. */
  base: string;
  /** The page to shoot, such as /admin/classes/56/monitor. */
  path: string;
  /** The fake teacher to log in as first; undefined = no login. */
  login: FakeTeacherName | undefined;
  /** One file for each theme. */
  shots: { theme: Theme; out: string }[];
  width: number;
  height: number;
  fullPage: boolean;
  /** A CSS selector to wait for before the shot. */
  waitFor: string | undefined;
  /** The Chrome executable; undefined = the installed stable Chrome. */
  chromePath: string | undefined;
};

export const SCREENSHOT_USAGE = `Usage: npm run screenshot -- --path <page> --out <file.png> [options]

  --path <page>       The page to shoot, such as /admin/classes/56/monitor (required).
  --out <file.png>    The output file (required). With --theme both: <name>-light.png and <name>-dark.png.
  --as <teacher>      Log in first as a fake teacher: ${Object.keys(FAKE_TEACHERS).join(", ")}.
  --theme <theme>     light (default), dark or both: the prefers-color-scheme to emulate.
  --base <url>        The app's origin. Default http://localhost:3000.
  --width <px>        Default 1280.
  --height <px>       Default 800.
  --full-page         Shoot the whole page, not only the window.
  --wait-for <css>    Wait for this selector before the shot.
  --chrome <path>     The Chrome executable. Default: $CHROME_PATH, else the installed Chrome.`;

const THEMES = { light: ["light"], dark: ["dark"], both: ["light", "dark"] } as const;

function positiveInt(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer, not "${value}".`);
  return n;
}

/** Adds "-<theme>" before the extension: monitor.png → monitor-dark.png. */
function withTheme(out: string, theme: Theme): string {
  const dot = out.lastIndexOf(".");
  const slash = Math.max(out.lastIndexOf("/"), out.lastIndexOf("\\"));
  return dot > slash ? `${out.slice(0, dot)}-${theme}${out.slice(dot)}` : `${out}-${theme}`;
}

/** Reads the command line of `npm run screenshot`. Throws an Error with a clear message on bad input. */
export function parseScreenshotArgs(argv: string[], env: Record<string, string | undefined>): ScreenshotOptions {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    options: {
      path: { type: "string" },
      out: { type: "string" },
      as: { type: "string" },
      theme: { type: "string" },
      base: { type: "string" },
      width: { type: "string" },
      height: { type: "string" },
      "full-page": { type: "boolean" },
      "wait-for": { type: "string" },
      chrome: { type: "string" },
    },
  });

  if (!values.path) throw new Error("--path is required.");
  if (!values.path.startsWith("/")) throw new Error(`--path must start with "/", such as /admin.`);
  if (!values.out) throw new Error("--out is required.");

  const login = values.as;
  if (login !== undefined && !Object.hasOwn(FAKE_TEACHERS, login)) {
    throw new Error(`--as must be one of: ${Object.keys(FAKE_TEACHERS).join(", ")}.`);
  }

  const theme = values.theme ?? "light";
  if (!Object.hasOwn(THEMES, theme)) throw new Error("--theme must be one of: light, dark, both.");
  const themes = THEMES[theme as keyof typeof THEMES];
  const out = values.out;

  return {
    base: (values.base ?? "http://localhost:3000").replace(/\/+$/, ""),
    path: values.path,
    login: login as FakeTeacherName | undefined,
    shots: themes.map((t) => ({ theme: t, out: themes.length > 1 ? withTheme(out, t) : out })),
    width: positiveInt("width", values.width, 1280),
    height: positiveInt("height", values.height, 800),
    fullPage: values["full-page"] ?? false,
    waitFor: values["wait-for"],
    chromePath: values.chrome ?? env.CHROME_PATH,
  };
}
