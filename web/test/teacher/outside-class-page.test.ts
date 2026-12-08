import { describe, expect, it } from "vitest";
import type { ClassSessionStatus } from "@/server/router-gateway";
import { outsideClassPageTitle } from "@/server/teacher-page";

/**
 * The title a teacher page (班級頁, 投影監看頁) shows for a 班級 that is not in the teacher's
 * list (ADR 0008). A 班級 that ended as a whole leaves the list, so a page reloaded after
 * the end must say 「課堂已結束」, not 「沒有權限」.
 */
const router = (status: ClassSessionStatus) => ({ classSessionStatus: async () => status });

describe("outsideClassPageTitle — a teacher page for a 班級 not in the teacher's list", () => {
  it("says 「課堂已結束」 when the page is about a 課堂 that is 已結束", async () => {
    expect(await outsideClassPageTitle(router({ ok: true, inProgress: false, status: "ended" }), 789)).toBe("課堂已結束");
  });

  it("says 「你沒有管理這個班級的權限」 when that 課堂 is still 進行中 or 未開始", async () => {
    for (const status of ["in_progress", "upcoming"] as const) {
      const answer = { ok: true, inProgress: status === "in_progress", status } as const;
      expect(await outsideClassPageTitle(router(answer), 789), status).toBe("你沒有管理這個班級的權限");
    }
  });

  it("says 「你沒有管理這個班級的權限」 when the page is about no 課堂", async () => {
    expect(await outsideClassPageTitle(router({ ok: true, inProgress: false, status: "ended" }), null)).toBe("你沒有管理這個班級的權限");
  });

  it("sends the teacher to the router-unavailable notice when the router cannot say", async () => {
    await expect(outsideClassPageTitle(router({ ok: false, reason: "unavailable" }), 789)).rejects.toMatchObject({
      digest: expect.stringContaining("router_unavailable"),
    });
  });
});
