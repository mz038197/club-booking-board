"use client";

import { useId, useState } from "react";
import { ui } from "@/app/ui";
import { presidentBusyNameError, presidentBusyTimeError, presidentBusyTimeLabel } from "@/board/president-busy";
import type { MonitorPresidentBusy } from "@/board/snapshot";
import s from "./board.module.css";

/** A new 社長有事 from the 日展開 form; start and end are "" for 整天. */
export type PresidentBusyDraft = { date: string; start: string; end: string; name: string };

/**
 * Teacher-only 社長有事 actions. Each returns the reason it failed, or null when it worked.
 * Without them (an 已結束 課堂) the 日展開 only lists the 社長有事.
 */
export type PresidentBusyActions = {
  add: (draft: PresidentBusyDraft) => Promise<string | null>;
  remove: (busy: MonitorPresidentBusy) => Promise<string | null>;
};

/** 「（已遮蔽）」: what the 日展開 shows for a name hidden by 遮蔽名稱. */
export const HIDDEN_NAME_LABEL = "（已遮蔽）";

/**
 * The 社長有事 part of the 日展開 (ADR 0009): each 社長有事 of the day with its 時段 (or
 * 「整天」) and name, and, for the teacher, a delete button and an add form whose date is
 * that day. It shows also on a day with no 可借格.
 */
export function PresidentBusyDay({
  date,
  busy,
  actions,
}: {
  date: string;
  /** The 社長有事 of this day, in 社長行事曆 order */
  busy: MonitorPresidentBusy[];
  actions?: PresidentBusyActions;
}) {
  const id = useId();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const timeError = presidentBusyTimeError(start, end);
  const nameError = presidentBusyNameError(name);
  const formError = timeError ?? nameError;

  const remove = async (b: MonitorPresidentBusy) => {
    if (!actions) return;
    setSending(b.id);
    setError(await actions.remove(b));
    setSending(null);
  };

  const add = async () => {
    setTouched(true);
    if (!actions || formError) return;
    setSending("add");
    const failed = await actions.add({ date, start, end, name: name.trim() });
    setSending(null);
    setError(failed);
    if (!failed) {
      setStart("");
      setEnd("");
      setName("");
      setTouched(false);
    }
  };

  return (
    <section className={`${s.card} ${s.busyDay}`} aria-label="社長有事">
      <h3>社長有事</h3>
      {busy.length === 0 ? (
        <p className={s.muted}>這一天社長沒有事。</p>
      ) : (
        <ul className={s.busyList}>
          {busy.map((b) => (
            <li key={b.id}>
              <span className={s.busyTime}>{presidentBusyTimeLabel(b)}</span>
              <span className={b.name === null ? s.muted : undefined}>{b.name ?? HIDDEN_NAME_LABEL}</span>
              {actions ? (
                <button
                  type="button"
                  className={s.busyDelete}
                  disabled={sending !== null}
                  onClick={() => void remove(b)}
                  aria-label={`刪除 ${presidentBusyTimeLabel(b)} ${b.name ?? HIDDEN_NAME_LABEL}`}
                >
                  刪除
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {actions ? (
        <form
          className={s.busyForm}
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label htmlFor={`${id}-start`} style={ui.label}>
            時段（選填，不填是整天）
          </label>
          <div style={ui.row}>
            <input
              id={`${id}-start`}
              type="time"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              aria-label="開始"
              aria-invalid={touched && timeError ? true : undefined}
              style={ui.input}
            />
            <span aria-hidden="true">–</span>
            <input
              type="time"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              aria-label="結束"
              aria-invalid={touched && timeError ? true : undefined}
              style={ui.input}
            />
          </div>
          <label htmlFor={`${id}-name`} style={ui.label}>
            名稱
          </label>
          <input
            id={`${id}-name`}
            value={name}
            placeholder="例如：社長看牙醫"
            onChange={(e) => setName(e.target.value)}
            aria-invalid={touched && nameError ? true : undefined}
            style={ui.input}
          />
          {touched && formError ? (
            <p role="alert" className={s.busyError}>
              {formError}
            </p>
          ) : null}
          <div>
            <button type="submit" disabled={sending !== null} style={{ ...ui.buttonPrimary, padding: "6px 12px" }}>
              新增社長有事
            </button>
          </div>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className={s.busyError}>
          {error}
        </p>
      ) : null}
    </section>
  );
}
