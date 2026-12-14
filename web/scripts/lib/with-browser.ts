import { execFileSync } from "node:child_process";

/** The part of a launched browser that withBrowser needs: a way to close it, and its PID. */
export type ClosableBrowser = {
  /** The PID of the browser process. Undefined when the browser was not started by us. */
  pid: number | undefined;
  close(): Promise<void>;
};

export type WithBrowserOptions = {
  /** Stops the browser by its PID. Default: killByPid. */
  kill?: (pid: number) => void;
  /** How long close() may take before the browser is stopped by its PID. Default 10 s. */
  closeTimeoutMs?: number;
};

/**
 * Stops a process by its PID: on Windows with its child processes (taskkill /T), elsewhere
 * only that process (SIGKILL). Never by the program name: other sessions run Chrome too.
 */
export function killByPid(pid: number): void {
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(pid, "SIGKILL");
    }
  } catch {
    // The process has already exited.
  }
}

/**
 * Launches a browser, runs the work with it, and always closes the browser, also when
 * the work throws. If close() fails or hangs, it stops the browser by its PID.
 */
export async function withBrowser<B extends ClosableBrowser, T>(
  launch: () => Promise<B>,
  work: (browser: B) => Promise<T>,
  { kill = killByPid, closeTimeoutMs = 10_000 }: WithBrowserOptions = {},
): Promise<T> {
  const browser = await launch();
  try {
    return await work(browser);
  } finally {
    await closeOrKill(browser, kill, closeTimeoutMs);
  }
}

async function closeOrKill(browser: ClosableBrowser, kill: (pid: number) => void, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    const outcome = await Promise.race([browser.close().then(() => "closed" as const), timedOut]);
    if (outcome === "closed") return;
  } catch {
    // close() failed: fall through and stop the process.
  } finally {
    clearTimeout(timer);
  }
  if (browser.pid !== undefined) kill(browser.pid);
}
