"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LiveBoard } from "@/components/board/LiveBoard";
import s from "@/components/board/board.module.css";
import { LOGIN_REQUIRED_PATH } from "@/auth/login-paths";
import type { BoardSlot } from "@/board/types";
import { cellDialogFor, type CellAction, type CellDialogContent } from "@/board/cell-dialog";
import { CellDialog } from "@/components/board/CellDialog";
import { CLASS_SESSION_READ_ONLY_NOTICE } from "@/client/api-answer";
import type { PresidentBusyActions } from "@/components/board/PresidentBusyDay";
import { teacherApi } from "../../../teacher-api";

/** Runs one teacher call; the server's message when it fails, null when it worked. */
async function sendBusy(call: () => Promise<unknown>): Promise<string | null> {
  try {
    await call();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "連線中斷，請再試一次";
  }
}

/**
 * The 投影監看頁: the live board on the monitor endpoint, plus the teacher-only
 * 投影顯示設定, 教師保留 (設保留／解除保留 under each 日展開 cell), 刪除海報
 * (a small × on the corner of a 預約's 海報 card) and 社長有事 add and delete (in the 日展開, ADR 0009). When the 課堂
 * ends (403), the board stops and the page re-renders to show 「課堂已結束」. `readOnly` (an
 * 已結束 課堂, ADR 0008) shows only the board: no setting is saved and no cell or 社長有事
 * action is offered.
 */
export function MonitorBoard({
  classId,
  sessionId,
  initialMask,
  initialFollow,
  readOnly = false,
}: {
  classId: number;
  sessionId: string;
  initialMask: boolean;
  initialFollow: boolean;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const toLogin = () => router.push(LOGIN_REQUIRED_PATH);
  const [mask, setMask] = useState(initialMask);
  const [saveError, setSaveError] = useState(false);
  const settingsUrl = `/api/teacher/sessions/${sessionId}/display-settings`;

  const save = async (change: { mask_names?: boolean; auto_follow?: boolean }) => {
    try {
      const res = await fetch(settingsUrl, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      });
      if (res.status === 401) toLogin();
      setSaveError(!res.ok);
      return res.ok;
    } catch {
      setSaveError(true);
      return false;
    }
  };

  const [cellError, setCellError] = useState<string | null>(null);
  const [cellBusy, setCellBusy] = useState<string | null>(null);

  /** Sends one 日展開 cell action (保留／刪除海報), then re-polls the board. */
  const sendCellAction = async (slot: BoardSlot, path: string, init: RequestInit, what: string, refresh: () => void) => {
    const url = `/api/teacher/sessions/${sessionId}/slots/${encodeURIComponent(slot.slot_id)}/${path}`;
    setCellBusy(slot.slot_id);
    try {
      const res = await fetch(url, init);
      if (res.status === 401) return toLogin();
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { message?: string } | null;
        setCellError(err?.message ?? `${what}沒有成功（${res.status}）`);
      } else {
        setCellError(null);
      }
    } catch {
      setCellError(`連線中斷，${what}沒有成功，請再試一次`);
    } finally {
      setCellBusy(null);
      refresh();
    }
  };

  /** The 日展開 cell whose action waits in the in-page dialog. */
  const [pending, setPending] = useState<{ slot: BoardSlot; dialog: CellDialogContent; refresh: () => void } | null>(
    null,
  );

  /** Runs a confirmed 設保留 (with the optional name)／解除保留／刪除海報 (the 預約 stays). */
  const runCellAction = (slot: BoardSlot, action: CellAction, name: string, refresh: () => void) => {
    switch (action) {
      case "setHold": {
        const init = { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) };
        return sendCellAction(slot, "hold", init, "保留", refresh);
      }
      case "releaseHold":
        return sendCellAction(slot, "hold", { method: "DELETE" }, "保留", refresh);
      case "deletePoster":
        return sendCellAction(slot, "poster", { method: "DELETE" }, "刪除海報", refresh);
    }
  };

  const busyPath = `/api/teacher/sessions/${sessionId}/president-busy`;
  /** 社長有事 add and delete (ADR 0009): each returns the server's reason when it fails. */
  const presidentBusyActions: PresidentBusyActions = {
    add: (input) => sendBusy(() => teacherApi("POST", busyPath, input)),
    remove: (busy) => sendBusy(() => teacherApi("DELETE", `${busyPath}/${busy.id}`)),
  };

  return (
    <>
      {pending ? (
        <CellDialog
          content={pending.dialog}
          onClose={() => setPending(null)}
          onConfirm={(name) => {
            const { slot, dialog, refresh } = pending;
            setPending(null);
            void runCellAction(slot, dialog.action, name, refresh);
          }}
        />
      ) : null}
      <LiveBoard
        source={`/api/teacher/sessions/${sessionId}/monitor`}
        initialFollow={initialFollow}
        onFollowChange={readOnly ? undefined : (follow) => void save({ auto_follow: follow })}
        onUnauthorized={toLogin}
        onForbidden={() => router.refresh()}
        cellAction={readOnly ? undefined : (slot, refresh) => {
          const dialog = cellDialogFor(slot);
          // 刪除海報 sits on the 海報 card (posterAction), not under the cell. A busy trigger is
          // aria-disabled, not disabled: a disabled button can't take back the focus when the
          // CellDialog closes after 確認.
          if (!dialog || dialog.action === "deletePoster") return null;
          const busy = cellBusy === slot.slot_id;
          return (
            <button
              type="button"
              className={s.cellAction}
              aria-label={dialog.triggerLabel}
              aria-disabled={busy || undefined}
              onClick={() => busy || setPending({ slot, dialog, refresh })}
            >
              {dialog.confirmLabel}
            </button>
          );
        }}
        posterAction={readOnly ? undefined : (slot, refresh) => {
          const dialog = cellDialogFor(slot);
          if (dialog?.action !== "deletePoster") return null;
          const busy = cellBusy === slot.slot_id;
          return (
            <button
              type="button"
              className={s.posterDelete}
              aria-label={dialog.triggerLabel}
              title={dialog.confirmLabel}
              aria-disabled={busy || undefined}
              onClick={() => busy || setPending({ slot, dialog, refresh })}
            >
              <span className={s.posterDeleteDot} aria-hidden="true">
                <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" focusable="false">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </span>
            </button>
          );
        }}
        presidentBusyActions={readOnly ? undefined : presidentBusyActions}
        controls={
          <>
            {cellError ? (
              <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--danger)" }}>
                {cellError}
              </p>
            ) : null}
            {readOnly ? (
              <p style={{ margin: 0, fontSize: 12, color: "var(--muted-fg)" }}>{CLASS_SESSION_READ_ONLY_NOTICE}</p>
            ) : (
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, color: "var(--muted-fg)", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={mask}
                  onChange={async (e) => {
                    const next = e.target.checked;
                    setMask(next);
                    if (!(await save({ mask_names: next }))) setMask(!next);
                  }}
                />
                遮蔽顯示名稱（王小明 → 王○明）
              </label>
            )}
            {saveError ? (
              <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--danger)" }}>
                設定沒有儲存，請再試一次
              </p>
            ) : null}
            <Link href={`/admin/classes/${classId}`} style={{ fontSize: 12, color: "var(--muted-fg)" }}>
              ← 回到教師後台
            </Link>
          </>
        }
      />
    </>
  );
}
