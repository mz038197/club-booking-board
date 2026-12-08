import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { adminLogOf } from "@/server/admin-log";
import { sessionBookingsOf } from "@/server/bookings";
import type { Db } from "@/server/db";
import { studentOpenApi } from "@/server/openapi";
import { agentBuilderSettings } from "@/server/public-urls";
import { getDeps } from "@/server/deps";
import { statsOf } from "@/server/live";
import { rosterOf } from "@/server/students";
import { CLASS_SESSION_ENDED_NOTICE, managedClass } from "@/server/http/teacher-auth";
import { CLASS_SESSION_READ_ONLY_NOTICE } from "@/client/api-answer";
import { classPageSelection } from "@/server/class-session-order";
import { boardOf, classSessionChoices, sessionById } from "@/server/sessions";
import { shareLinkOf } from "@/server/share-links";
import { outsideClassPageTitle, requireTeacherPage } from "@/server/teacher-page";
import { ui } from "@/app/ui";
import { AdminHeader } from "../../admin-header";
import { LiveMode, type LiveData } from "./live-mode";
import { ShareStep } from "./steps/share-step";
import { PauseSwitch } from "./pause-switch";
import { prepSteps, type SessionContext } from "./prep-steps";
import { SessionBar, type ClassSessionOption } from "./session-bar";
import { Workspace } from "./workspace";

export const dynamic = "force-dynamic";

/** Everything the ② 上課中 view shows, read in one go. */
async function liveData(db: Db, sessionId: string): Promise<LiveData> {
  const [stats, bookings, roster, adminLog] = await Promise.all([
    statsOf(db, sessionId),
    sessionBookingsOf(db, sessionId),
    rosterOf(db, sessionId),
    adminLogOf(db, sessionId, 50),
  ]);
  return { sessionId, stats, bookings, roster, adminLog };
}

/**
 * 班級頁: 課堂選單 (every 課堂 the router lists, by start time with a state tag, ADR 0008;
 * 建立堂課 on a 未開始 or 進行中 one without a 堂課) + the selected 課堂's 堂課 workspace
 * (① 課前準備 wizard; ② 上課中). `?class_session=<id>` picks a 課堂; without it the page
 * redirects to the default (`classPageSelection`), so it keeps that 課堂 when it ends.
 * An 已結束 課堂 shows its 堂課 read-only under 「課堂已結束，只能檢視」:
 * 統計, 預約, 名冊, 操作紀錄 and the 投影監看頁 link, with no edit control. A 課堂 no longer
 * listed shows 「課堂已結束」. A 班級 not in the teacher's list shows `outsideClassPageTitle`.
 */
export default async function ClassPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ class_session?: string | string[] }>;
}) {
  const access = await requireTeacherPage();
  const raw = (await params).classId;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const cls = managedClass(access, Number(raw));
  const deps = await getDeps();
  const wanted = (await searchParams).class_session;
  // `?class_session=` as a 課堂 id; a value that is not an id matches no 課堂.
  const wantedId = typeof wanted === "string" ? (/^\d{1,9}$/.test(wanted) ? Number(wanted) : Number.NaN) : null;
  if (!cls) {
    // A 班級 that ended as a whole leaves the list: a reloaded page says 「課堂已結束」 (ADR 0008).
    const title = await outsideClassPageTitle(
      deps.gateway,
      wantedId !== null && Number.isInteger(wantedId) ? wantedId : null,
    );
    return (
      <>
        <AdminHeader access={access} />
        <main style={{ maxWidth: 720, margin: "0 auto", padding: "32px 16px" }}>
          <div style={ui.card}>
            <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{title}</h1>
          </div>
        </main>
      </>
    );
  }

  const selection = classPageSelection(cls.classSessions, wantedId);
  // Pin the default 課堂 in the URL: the 上課中 poll's refresh then keeps it after it ends.
  if ("pin" in selection) redirect(`/admin/classes/${cls.id}?class_session=${selection.pin}`);
  if ("unlisted" in selection) {
    return (
      <>
        <AdminHeader access={access} classId={cls.id} />
        <main style={{ maxWidth: 720, margin: "0 auto", padding: "32px 16px" }}>
          <div style={{ ...ui.card, display: "grid", gap: 12 }}>
            <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{CLASS_SESSION_ENDED_NOTICE}</h1>
            <p style={{ ...ui.muted, margin: 0 }}>這個課堂已經結束，或不在這個班級的課堂清單裡，不能再操作它的堂課。</p>
            <Link href={`/admin/classes/${cls.id}`} style={{ ...ui.buttonOutline, width: "fit-content" }}>
              回到{cls.name}
            </Link>
          </div>
        </main>
      </>
    );
  }
  const { db } = deps;
  const now = deps.now();
  const classSessions: ClassSessionOption[] = (await classSessionChoices(db, cls)).map((c) => ({
    id: c.id,
    name: c.name,
    status: c.status,
    session: c.session ? { id: c.session.id, name: c.session.name, slotCount: c.session.slotCount } : null,
    copySource: c.copySource,
  }));
  const picked = classSessions.find((s) => s.id === selection.show) ?? null;
  const ended = picked?.status === "ended";
  const session = picked?.session ? await sessionById(db, picked.session.id) : null;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const settings = agentBuilderSettings(process.env, origin);
  const ctx: SessionContext | null = session && !ended
    ? {
        cls,
        session,
        slots: await boardOf(db, session.id),
        agentBuilder: { settings, openApi: JSON.stringify(studentOpenApi(settings.apiBaseUrl), null, 2) },
        rosterCount: (await rosterOf(db, session.id)).length,
        shareLinkExpiresAt: (await shareLinkOf(db, session.id, now))?.expiresAt ?? null,
        now,
      }
    : null;

  return (
    <>
      <AdminHeader access={access} classId={cls.id} />
      <main style={{ maxWidth: 1120, margin: "0 auto", padding: "24px 16px", display: "grid", gap: 16 }}>
        <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>{cls.name}</h1>
        <SessionBar
          classId={cls.id}
          selectedId={picked?.id ?? null}
          classSessions={classSessions}
        />
        {ended ? (
          <section style={{ ...ui.card, display: "grid", gap: 8 }} data-testid="read-only-notice">
            <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>{CLASS_SESSION_READ_ONLY_NOTICE}</h2>
            <p style={{ ...ui.muted, margin: 0 }}>
              {session
                ? "你可以看這個堂課的預約、名冊和投影監看頁，但不能修改。"
                : "這個課堂沒有堂課，也不能再建立。請選擇其他課堂。"}
            </p>
          </section>
        ) : null}
        {ended && session ? (
          <LiveMode
            data={await liveData(db, session.id)}
            readOnly
            monitorLink={<MonitorLink classId={cls.id} sessionId={session.id} />}
          />
        ) : null}
        {ctx ? (
          <Workspace
            key={ctx.session.id}
            steps={prepSteps(ctx)}
            live={
              <LiveMode
                data={await liveData(db, ctx.session.id)}
                pauseSwitch={<PauseSwitch sessionId={ctx.session.id} paused={ctx.session.paused} />}
                shareLink={
                  <ShareStep sessionId={ctx.session.id} expiresAt={ctx.shareLinkExpiresAt} />
                }
                monitorLink={<MonitorLink classId={cls.id} sessionId={ctx.session.id} />}
              />
            }
          />
        ) : null}
      </main>
    </>
  );
}

function MonitorLink({ classId, sessionId }: { classId: number; sessionId: string }) {
  return (
    <a
      href={`/admin/classes/${classId}/monitor?session=${sessionId}`}
      target="_blank"
      rel="noreferrer"
      style={{ ...ui.buttonOutline, textDecoration: "none" }}
    >
      投影監看頁 ↗
    </a>
  );
}
