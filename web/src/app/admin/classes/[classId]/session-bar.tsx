"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ui } from "@/app/ui";
import { teacherApi } from "../../teacher-api";

/** A 進行中 課堂 of the 班級 and its 堂課 (null until the teacher makes one). */
export type ClassSessionOption = {
  id: number;
  name: string;
  session: { id: string; name: string; slotCount: number } | null;
  /** The 堂課 that 複製堂課 would copy (null when there is none). */
  copySource: { id: string; name: string } | null;
};

/** 課堂選單 (進行中 課堂 only, ADR 0007) + 建立堂課 or 複製堂課 on a 課堂 that has none. */
export function SessionBar({
  classId,
  classSessions,
  selectedId,
}: {
  classId: number;
  classSessions: ClassSessionOption[];
  selectedId: number | null;
}) {
  const router = useRouter();
  const selected = classSessions.find((s) => s.id === selectedId) ?? null;

  if (!selected) {
    return (
      <section style={{ ...ui.card, padding: 16 }}>
        <p style={{ ...ui.muted, margin: 0 }}>
          這個班級現在沒有進行中的課堂。請在 router 開始一個課堂，再重新整理這一頁。
        </p>
      </section>
    );
  }

  return (
    <section style={{ ...ui.card, padding: 16, display: "grid", gap: 12 }}>
      <div style={ui.row}>
        <select
          aria-label="選擇課堂"
          value={selected.id}
          onChange={(e) => router.push(`/admin/classes/${classId}?class_session=${e.target.value}`)}
          style={{ ...ui.input, maxWidth: 320 }}
        >
          {classSessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.session ? "" : "（還沒有堂課）"}
            </option>
          ))}
        </select>
        {selected.session ? (
          <span style={ui.badge} data-testid="session-name">
            堂課：{selected.session.name}
          </span>
        ) : null}
      </div>
      {selected.session ? null : (
        <NewSessionForm key={selected.id} classId={classId} classSession={selected} />
      )}
    </section>
  );
}

function NewSessionForm({ classId, classSession }: { classId: number; classSession: ClassSessionOption }) {
  const router = useRouter();
  const [name, setName] = useState(classSession.name);
  const [copy, setCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const source = classSession.copySource;
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await teacherApi("POST", `/api/teacher/classes/${classId}/sessions`, {
        class_session_id: classSession.id,
        name,
        ...(copy && source ? { copy_previous: true } : {}),
      });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ display: "grid", gap: 12, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
      <p style={{ ...ui.muted, margin: 0 }}>
        這個課堂還沒有堂課，學生的 Agent 會收到「老師還沒開放預約」。建立堂課後，用這個課堂金鑰的學生就進到這個堂課。
      </p>
      <label style={{ display: "grid", gap: 4 }}>
        <span style={ui.label}>堂課名稱</span>
        <input
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
          style={ui.input}
        />
      </label>
      {source ? (
        <fieldset style={{ display: "grid", gap: 4, border: "none", padding: 0, margin: 0 }}>
          <legend style={ui.label}>開始方式</legend>
          <label>
            <input type="radio" name="start" checked={!copy} onChange={() => setCopy(false)} /> 從空的堂課開始
          </label>
          <label>
            <input type="radio" name="start" checked={copy} onChange={() => setCopy(true)} />{" "}
            從上一個課堂複製「{source.name}」
          </label>
          {copy ? (
            <p style={{ ...ui.muted, margin: 0 }}>
              複製可借清單、預約規則、顯示設定與教師保留；不複製預約、海報與名冊。複製以後兩個堂課互不影響。
            </p>
          ) : null}
        </fieldset>
      ) : (
        <p style={{ ...ui.muted, margin: 0 }}>
          這個班級之前的課堂沒有堂課，所以不能複製。請從空的堂課開始。
        </p>
      )}
      {error ? <p style={{ ...ui.alert, margin: 0 }}>{error}</p> : null}
      <div>
        <button type="submit" disabled={busy} style={ui.buttonPrimary}>
          {busy ? (copy ? "複製中…" : "建立中…") : copy ? "複製堂課" : "建立堂課"}
        </button>
      </div>
    </form>
  );
}
