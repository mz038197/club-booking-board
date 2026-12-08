"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { answerMessage, CLASS_SESSION_ENDED_NOTICE } from "@/client/api-answer";
import type { AdminLogEntry } from "@/server/admin-log";
import type { SessionBooking } from "@/server/bookings";
import type { SessionStats } from "@/server/live";
import type { RosterEntry } from "@/server/students";
import { ui } from "@/app/ui";
import { ConfirmButton } from "../../confirm-button";
import { teacherApi } from "../../teacher-api";

/** How often the 上課中 view re-reads the server (看板輪詢, ADR 0002). */
const POLL_MS = 4000;

export type LiveData = {
  sessionId: string;
  stats: SessionStats;
  bookings: SessionBooking[];
  roster: RosterEntry[];
  adminLog: AdminLogEntry[];
};

const shortDate = (d: string) => {
  const day = "日一二三四五六"[new Date(`${d}T00:00:00Z`).getUTCDay()];
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}（${day}）`;
};
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("zh-Hant", { hour12: false, timeZone: "Asia/Taipei" });

/**
 * ② 上課中 (原型版本 C): 暫停＋投影監看頁＋重置堂課 on top, then 統計, 預約（可強制取消）,
 * 名冊, 學生分享連結 and 教師操作紀錄. Re-reads the server every few seconds.
 *
 * Slots filled by page.tsx: `pauseSwitch` (#19 暫停 switch), `monitorLink` (#21 投影監看頁),
 * `shareLink` (#22 學生分享連結 card).
 *
 * `readOnly` (an 已結束 課堂, ADR 0008): no 重置堂課 and no 強制取消, and no polling, since
 * nothing can change any more. The page leaves out the 暫停 switch and the 分享連結 card.
 */
export function LiveMode({
  data,
  pauseSwitch,
  monitorLink,
  shareLink,
  readOnly = false,
}: {
  data: LiveData;
  pauseSwitch?: ReactNode;
  monitorLink?: ReactNode;
  shareLink?: ReactNode;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);

  // Each poll first asks for the 堂課: a 403 (課堂已結束, ADR 0007) stops the polling.
  useEffect(() => {
    if (readOnly) return;
    let stopped = false;
    const t = window.setInterval(async () => {
      const res = await fetch(`/api/teacher/sessions/${data.sessionId}`, { cache: "no-store" }).catch(() => null);
      if (stopped) return;
      if (res?.status === 403) {
        stopped = true;
        window.clearInterval(t);
        setEnded(await answerMessage(res, CLASS_SESSION_ENDED_NOTICE));
        return;
      }
      router.refresh();
    }, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
  }, [router, data.sessionId, readOnly]);

  if (ended) {
    return (
      <section style={{ ...ui.card, padding: 16 }}>
        <h2 style={{ ...ui.h2, margin: 0 }}>{ended}</h2>
        <p style={{ ...ui.muted, margin: "4px 0 0" }}>上課中畫面停止更新。重新整理這一頁可以看到目前進行中的課堂。</p>
      </section>
    );
  }

  async function act(method: string, path: string) {
    setError(null);
    try {
      await teacherApi(method, `/api/teacher/sessions/${data.sessionId}${path}`);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section style={{ ...ui.card, padding: 16, ...ui.row, justifyContent: "space-between", gap: 16 }}>
        {pauseSwitch}
        <div style={ui.row}>
          {monitorLink}
          {readOnly ? null : (
            <ConfirmButton
              label="重置堂課"
              confirmLabel="確定重置？清空全部預約與 API 呼叫紀錄"
              onConfirm={() => act("POST", "/reset")}
            />
          )}
        </div>
      </section>
      {error ? <p style={{ ...ui.alert, margin: 0 }}>{error}</p> : null}
      <Stats stats={data.stats} />
      <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
        <section style={{ ...ui.card, padding: 16, flex: "1 1 480px", minWidth: 0 }}>
          <h2 style={ui.h2}>{readOnly ? "預約" : "預約（可強制取消）"}</h2>
          <BookingList
            bookings={data.bookings}
            onCancel={readOnly ? undefined : (id) => act("DELETE", `/bookings/${id}`)}
          />
        </section>
        <div style={{ display: "grid", gap: 16, flex: "1 1 320px", minWidth: 0 }}>
          <section style={{ ...ui.card, padding: 16 }}>
            <h2 style={ui.h2}>名冊（{data.roster.length} 人呼叫過）</h2>
            <Roster roster={data.roster} />
          </section>
          {shareLink ? (
            <section style={{ ...ui.card, padding: 16 }}>
              <h2 style={ui.h2}>學生分享連結</h2>
              {shareLink}
            </section>
          ) : null}
          <section style={{ ...ui.card, padding: 16 }}>
            <h2 style={ui.h2}>操作紀錄</h2>
            <AdminLog entries={data.adminLog} />
          </section>
        </div>
      </div>
    </div>
  );
}

function Stats({ stats }: { stats: SessionStats }) {
  const items = [
    ["可借格", stats.slotCount],
    ["已借", stats.bookedCount],
    ["已呼叫的學生", stats.calledStudents],
    ["已預約的學生", stats.bookedStudents],
  ] as const;
  return (
    <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12, margin: 0 }}>
      {items.map(([label, value]) => (
        <div key={label} style={{ ...ui.card, padding: 16 }}>
          <dt style={{ ...ui.muted, fontSize: 13 }}>{label}</dt>
          <dd style={{ margin: "4px 0 0", fontSize: 28, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 預約 by date; each with 強制取消 when `onCancel` is given. */
function BookingList({ bookings, onCancel }: { bookings: SessionBooking[]; onCancel?: (bookingId: string) => void }) {
  if (bookings.length === 0) return <p style={{ ...ui.muted, margin: 0 }}>還沒有預約。</p>;
  const dates = [...new Set(bookings.map((b) => b.date))];
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: 8, maxHeight: 520, overflow: "auto" }}>
      {dates.map((d) => (
        <div key={d}>
          <div style={{ position: "sticky", top: 0, background: "var(--muted)", padding: "4px 12px", fontSize: 13, fontWeight: 600 }}>
            {shortDate(d)}
          </div>
          {bookings
            .filter((b) => b.date === d)
            .map((b) => (
              <div
                key={b.booking_id}
                style={{
                  display: "grid",
                  gridTemplateColumns: "100px 70px 1fr auto",
                  alignItems: "center",
                  gap: 8,
                  padding: "6px 12px",
                  borderTop: "1px solid var(--muted)",
                  fontSize: 14,
                }}
              >
                <span style={ui.mono}>
                  {b.start}–{b.end}
                </span>
                <span>{b.room}</span>
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {b.display_name} <span style={{ ...ui.muted, fontSize: 12 }}>{clock(b.booked_at)}</span>
                </span>
                {onCancel ? (
                  <ConfirmButton
                    label="強制取消"
                    confirmLabel="確定取消？"
                    style={ui.buttonGhost}
                    onConfirm={() => onCancel(b.booking_id)}
                  />
                ) : (
                  <span />
                )}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}

/** 名冊：不匯入；呼叫過的學生才出現，依第一次呼叫排序. */
function Roster({ roster }: { roster: RosterEntry[] }) {
  if (roster.length === 0) {
    return (
      <p style={{ ...ui.muted, margin: 0 }}>還沒有學生呼叫過。學生的 Agent 第一次呼叫時，名字就會出現在這裡。</p>
    );
  }
  return (
    <ol style={{ margin: 0, paddingLeft: 24, display: "grid", gap: 4, fontSize: 14, maxHeight: 320, overflow: "auto" }}>
      {roster.map((r) => (
        <li key={r.studentId}>
          <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span>{r.displayName}</span>
            <span style={r.bookedCount ? { color: "var(--success-fg)" } : { ...ui.muted, fontSize: 14 }}>
              {r.bookedCount ? `已預約 ${r.bookedCount} 格` : "尚未預約"}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function AdminLog({ entries }: { entries: AdminLogEntry[] }) {
  if (entries.length === 0) return <p style={{ ...ui.muted, margin: 0 }}>還沒有操作。</p>;
  return (
    <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6, fontSize: 13, maxHeight: 280, overflow: "auto" }}>
      {entries.map((e, i) => (
        <li key={`${e.at}-${i}`}>
          <span style={{ ...ui.muted, ...ui.mono, fontSize: 12 }}>{clock(e.at)}</span> {e.message}
          <span style={{ ...ui.muted, fontSize: 12 }}>（{e.teacher.displayName}）</span>
        </li>
      ))}
    </ol>
  );
}
