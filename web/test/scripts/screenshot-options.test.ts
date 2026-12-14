import { describe, expect, it } from "vitest";
import { parseScreenshotArgs } from "../../scripts/lib/screenshot-options";

describe("parseScreenshotArgs", () => {
  it("takes one light shot of a page on localhost:3000, with no login, by default", () => {
    expect(parseScreenshotArgs(["--path", "/", "--out", "C:/tmp/home.png"], {})).toEqual({
      base: "http://localhost:3000",
      path: "/",
      login: undefined,
      shots: [{ theme: "light", out: "C:/tmp/home.png" }],
      width: 1280,
      height: 800,
      fullPage: false,
      waitFor: undefined,
      chromePath: undefined,
    });
  });

  it("logs in as a fake teacher and shoots both themes into two files", () => {
    const options = parseScreenshotArgs(
      ["--path", "/admin/classes/56/monitor", "--as", "teacher", "--theme", "both", "--out", "C:/tmp/monitor.png"],
      {},
    );

    expect(options.login).toBe("teacher");
    expect(options.shots).toEqual([
      { theme: "light", out: "C:/tmp/monitor-light.png" },
      { theme: "dark", out: "C:/tmp/monitor-dark.png" },
    ]);
  });

  it("reads the size, the base URL, the selector to wait for and the Chrome path", () => {
    const options = parseScreenshotArgs(
      [
        "--path", "/admin",
        "--out", "a.png",
        "--base", "http://localhost:3100/",
        "--width", "390",
        "--height", "844",
        "--full-page",
        "--wait-for", "main h1",
        "--theme", "dark",
      ],
      { CHROME_PATH: "C:/Chrome/chrome.exe" },
    );

    expect(options).toMatchObject({
      base: "http://localhost:3100",
      width: 390,
      height: 844,
      fullPage: true,
      waitFor: "main h1",
      chromePath: "C:/Chrome/chrome.exe",
      shots: [{ theme: "dark", out: "a.png" }],
    });
  });

  it.each([
    [["--out", "a.png"], /--path/],
    [["--path", "/"], /--out/],
    [["--path", "admin", "--out", "a.png"], /start with "\/"/],
    [["--path", "/", "--out", "a.png", "--as", "principal"], /teacher, otherTeacher, noClasses, admin/],
    [["--path", "/", "--out", "a.png", "--theme", "sepia"], /light, dark, both/],
    [["--path", "/", "--out", "a.png", "--width", "wide"], /--width/],
    [["--path", "/", "--out", "shots/monitor.jpg"], /\.png/],
  ])("refuses %j", (argv, message) => {
    expect(() => parseScreenshotArgs(argv, {})).toThrow(message);
  });
});
