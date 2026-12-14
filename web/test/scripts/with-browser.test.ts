import { describe, expect, it } from "vitest";
import { withBrowser, type ClosableBrowser } from "../../scripts/lib/with-browser";

function fakeBrowser(pid: number | undefined, close: () => Promise<void> = async () => {}) {
  const calls: string[] = [];
  const browser: ClosableBrowser = {
    pid,
    close: async () => {
      calls.push("close");
      await close();
    },
  };
  return { browser, calls };
}

describe("withBrowser", () => {
  it("returns the work's result and closes the browser", async () => {
    const { browser, calls } = fakeBrowser(100);
    const killed: number[] = [];

    const result = await withBrowser(async () => browser, async () => "shot.png", {
      kill: (pid) => killed.push(pid),
    });

    expect(result).toBe("shot.png");
    expect(calls).toEqual(["close"]);
    expect(killed).toEqual([]);
  });

  it("closes the browser when the work throws, and rethrows the error", async () => {
    const { browser, calls } = fakeBrowser(100);

    await expect(
      withBrowser(async () => browser, async () => {
        throw new Error("login failed");
      }, { kill: () => {} }),
    ).rejects.toThrow("login failed");

    expect(calls).toEqual(["close"]);
  });

  it("stops the browser by its PID when close fails", async () => {
    const { browser } = fakeBrowser(4321, async () => {
      throw new Error("Target closed");
    });
    const killed: number[] = [];

    await withBrowser(async () => browser, async () => "ok", { kill: (pid) => killed.push(pid) });

    expect(killed).toEqual([4321]);
  });

  it("stops the browser by its PID when close does not finish in time", async () => {
    const { browser } = fakeBrowser(4321, () => new Promise(() => {}));
    const killed: number[] = [];

    await withBrowser(async () => browser, async () => "ok", {
      kill: (pid) => killed.push(pid),
      closeTimeoutMs: 10,
    });

    expect(killed).toEqual([4321]);
  });

  it("keeps the work's error when close also fails", async () => {
    const { browser } = fakeBrowser(4321, async () => {
      throw new Error("Target closed");
    });
    const killed: number[] = [];

    await expect(
      withBrowser(async () => browser, async () => {
        throw new Error("page not found");
      }, { kill: (pid) => killed.push(pid) }),
    ).rejects.toThrow("page not found");
    expect(killed).toEqual([4321]);
  });
});
