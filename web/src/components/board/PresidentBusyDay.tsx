"use client";

import { useId, useState } from "react";
import { ui } from "@/app/ui";
import {
  presidentBusyNameError,
  presidentBusyTimeError,
  presidentBusyTimeLabel,
  type PresidentBusyInput,
} from "@/board/president-busy";
import type { MonitorPresidentBusy } from "@/board/snapshot";
import s from "./board.module.css";

/**
 * Teacher-only 社長有事 actions. Each returns the reason it failed, or null when it worked.
 * Without them (an 已結束 課堂) the 日展開 only lists the 社長有事.
 */
export type PresidentBusyActions = {
  /** `input` has a null start and end for 整天, as the API takes it. */
  add: (input: PresidentBusyInput) => Promise<string | null>;
  remove: (busy: MonitorPresidentBusy) => Promise<string | null>;
};

/** The call that runs now: no button works until it ends. */
type Pending = "add" | "remove" | null;

/** 「（已遮蔽）」: what the 日展開 shows for a name hidden by 遮蔽名稱. */
export const HIDDEN_NAME_LABEL = "（已遮蔽）";

/**
 * The 社長有事 part of the 日展開 (ADR 0009): each 社長有事 of the day with its 時段 (or
 * 「整天」) and name, and, for the teacher, a delete button and an add form whose date is
 * that day. It shows also on a day with no 可借格.
 */
export function PresidentBusyDay({
  date,
  dayBusy,
  actions,
}: {
  date: string;
  /** The 社長有事 of this day, in 社長行事曆 order */
  dayBusy: MonitorPresidentBusy[];
  actions?: PresidentBusyActions;
}) {
  const id = useId();
  // The time inputs give "" when empty; the form turns "" into null (整天) before it uses them.
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<string | null>(null);

  const time = { start: start || null, end: end || null };
  const timeError = presidentBusyTimeError(time.start, time.end);
  const nameError = presidentBusyNameError(name);
  const formError = timeError ?? nameError;

  const remove = async (busy: MonitorPresidentBusy) => {
    if (!actions) return;
    setPending("remove");
    setError(await actions.remove(busy));
    setPending(null);
  };

  const add = async () => {
    setTouched(true);
    if (!actions || formError) return;
    setPending("add");
    const failed = await actions.add({ date, ...time, name: name.trim() });
    setPending(null);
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
      {dayBusy.length === 0 ? (
        <p className={s.muted}>這一天社長沒有事。</p>
      ) : (
        <ul className={s.busyList}>
          {dayBusy.map((b) => (
            <li key={b.id}>
              <span className={s.busyTime}>{presidentBusyTimeLabel(b)}</span>
              <span className={b.name === null ? s.muted : undefined}>{b.name ?? HIDDEN_NAME_LABEL}</span>
              {actions ? (
                <button
                  type="button"
                  className={s.busyDelete}
                  disabled={pending !== null}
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
            <button type="submit" disabled={pending !== null} style={{ ...ui.buttonPrimary, padding: "6px 12px" }}>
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
