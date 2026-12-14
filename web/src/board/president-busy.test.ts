import { describe, expect, it } from "vitest";
import { presidentBusyNameError, presidentBusyTimeError, presidentBusyTimeLabel } from "./president-busy";

describe("presidentBusyNameError — 社長有事的名稱", () => {
  it("needs 1–20 字 after trimming, counted in Unicode code points", () => {
    expect(presidentBusyNameError("社長出國比賽")).toBeNull();
    expect(presidentBusyNameError("  " + "忙".repeat(20) + "  ")).toBeNull();
    expect(presidentBusyNameError("😀".repeat(20))).toBeNull();
    expect(presidentBusyNameError("   ")).toBe("名稱必填");
    expect(presidentBusyNameError("忙".repeat(21))).toBe("名稱最多 20 字");
  });
});

describe("presidentBusyTimeError — 社長有事的時段", () => {
  it("takes no 時段 (整天) or a full HH:MM 時段 whose end is later than its start", () => {
    expect(presidentBusyTimeError(null, null)).toBeNull();
    expect(presidentBusyTimeError("", "")).toBeNull();
    expect(presidentBusyTimeError("13:00", "15:00")).toBeNull();
    expect(presidentBusyTimeError("13:00", "")).toBe("時段的開始和結束要都填或都不填");
    expect(presidentBusyTimeError(undefined, "15:00")).toBe("時段的開始和結束要都填或都不填");
    expect(presidentBusyTimeError("24:00", "25:00")).toBe("時段必須是 HH:MM，例如 13:00");
    expect(presidentBusyTimeError("15:00", "13:00")).toBe("時段 15:00–13:00 的結束必須晚於開始");
  });

  it("labels a 時段 or 「整天」", () => {
    expect(presidentBusyTimeLabel({ start: "13:00", end: "15:00" })).toBe("13:00–15:00");
    expect(presidentBusyTimeLabel({ start: null, end: null })).toBe("整天");
  });
});
