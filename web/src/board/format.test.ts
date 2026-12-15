import { describe, expect, it } from "vitest";
import { bookedCellText, remainingText } from "./format";

describe("remainingText — 分享連結剩餘時間", () => {
  const expires = "2026-12-16T15:00:00.000Z";

  it("shows hours and minutes", () => {
    expect(remainingText(expires, new Date("2026-12-16T03:00:00Z"))).toBe("剩 12 小時 0 分");
    expect(remainingText(expires, new Date("2026-12-16T13:30:00Z"))).toBe("剩 1 小時 30 分");
  });

  it("rounds a partial minute up and drops hours under one", () => {
    expect(remainingText(expires, new Date("2026-12-16T14:58:30Z"))).toBe("剩 2 分");
  });

  it("says 已過期 once expired", () => {
    expect(remainingText(expires, new Date("2026-12-16T15:00:00Z"))).toBe("已過期");
  });
});

describe("bookedCellText — 已借格上的社團名稱與顯示名稱", () => {
  it("shows the 社團名稱 and the 顯示名稱 of a 預約", () => {
    expect(bookedCellText({ booked_by: "王小明", club: "熱舞社" })).toEqual({ club: "熱舞社", name: "王小明" });
  });

  it("shows only the 顯示名稱 for an old 預約 without a 社團名稱", () => {
    expect(bookedCellText({ booked_by: "王小明" })).toEqual({ club: null, name: "王小明" });
    expect(bookedCellText({ booked_by: "王小明", club: "  " })).toEqual({ club: null, name: "王小明" });
  });

  it("shows a 教師保留 name once, because its 社團名稱 is the same name", () => {
    expect(bookedCellText({ booked_by: "吉他社", club: "吉他社", held: true })).toEqual({ club: null, name: "吉他社" });
    // The 分享連結 has no `held`: the same name still shows once.
    expect(bookedCellText({ booked_by: "保留", club: "保留" })).toEqual({ club: null, name: "保留" });
  });

  it("keeps the 社團名稱 when the 顯示名稱 is masked (遮蔽名稱)", () => {
    expect(bookedCellText({ booked_by: "王○明", club: "熱舞社" })).toEqual({ club: "熱舞社", name: "王○明" });
  });
});
