import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { loginErrorPath } from "@/auth/login-paths";
import { getDeps, type Deps } from "@/server/deps";
import {
  CLASS_SESSION_ENDED_NOTICE,
  managedClass,
  managedClassSession,
  NOT_YOUR_CLASS_NOTICE,
  outsideClassRefusal,
} from "@/server/http/teacher-auth";
import { classSessionChoices, sessionById } from "@/server/sessions";
import { requireTeacherPage } from "@/server/teacher-page";
import { isUuid } from "@/server/uuid";
import { ui } from "@/app/ui";
import { MonitorBoard } from "./monitor-board";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "投影監看｜社團教室出借看板" };

/**
 * 投影監看頁 of a 班級: `?session=<id>` for one 堂課 of a 課堂 of the 班級; without it, the
 * 堂課 of the first 未開始 or 進行中 課堂 (by start time) that has one. The 堂課 of an 已結束
 * 課堂 shows read-only (no 顯示設定, 保留 or 刪除海報); one whose 課堂 is no longer listed
 * shows 「課堂已結束」 (ADR 0007, 0008).
 */
export default async function MonitorPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ session?: string | string[] }>;
}) {
  const access = await requireTeacherPage();
  const raw = (await params).classId;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const cls = managedClass(access, Number(raw));
  const deps = await getDeps();
  const wanted = (await searchParams).session;
  if (!cls) return outsideClassNotice(deps, Number(raw), typeof wanted === "string" ? wanted : null);

  let sessionId: string | null = typeof wanted === "string" ? wanted : null;
  if (sessionId === null) {
    const choices = await classSessionChoices(deps.db, cls);
    sessionId = choices.find((c) => c.session && c.status !== "ended")?.session?.id ?? null;
  }
  if (!sessionId) {
    return <Notice title={`${cls.name}還沒有堂課`} detail="先在教師後台的未開始或進行中課堂建立堂課與可借清單。" classId={cls.id} />;
  }
  const session = isUuid(sessionId) ? await sessionById(deps.db, sessionId) : null;
  if (!session || session.classId !== cls.id) notFound();
  const managed = managedClassSession(access, session);
  if (!managed) {
    return <Notice title={CLASS_SESSION_ENDED_NOTICE} detail="這個堂課的課堂已經結束，投影監看頁停止更新。" classId={cls.id} />;
  }

  return (
    <MonitorBoard
      classId={cls.id}
      sessionId={session.id}
      initialMask={session.maskNames}
      initialFollow={session.autoFollow}
      readOnly={managed.readOnly}
    />
  );
}

/**
 * The notice for a 班級 not in the teacher's list. When the page shows one of its 堂課 and the
 * router says that 課堂 is not 進行中, the whole 班級 ended: 「課堂已結束」, not 「沒有權限」 (ADR 0008).
 */
async function outsideClassNotice(deps: Deps, classId: number, sessionId: string | null) {
  const session = sessionId && isUuid(sessionId) ? await sessionById(deps.db, sessionId) : null;
  if (session?.classId === classId) {
    const refusal = await outsideClassRefusal(deps.gateway, session.classSessionId);
    if (refusal.code === "ROUTER_UNAVAILABLE") redirect(loginErrorPath("router_unavailable"));
    if (refusal.code === "CLASS_SESSION_ENDED") {
      return <Notice title={CLASS_SESSION_ENDED_NOTICE} detail="這個堂課的課堂已經結束，投影監看頁停止更新。" />;
    }
  }
  return <Notice title={NOT_YOUR_CLASS_NOTICE} />;
}

function Notice({ title, detail, classId }: { title: string; detail?: string; classId?: number }) {
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "32px 16px" }}>
      <div style={ui.card}>
        <h1 style={{ fontSize: 18, fontWeight: 600, margin: detail ? "0 0 4px" : 0 }}>{title}</h1>
        {detail ? <p style={{ ...ui.muted, margin: "0 0 12px" }}>{detail}</p> : null}
        <Link href={classId ? `/admin/classes/${classId}` : "/admin"} style={ui.buttonOutline}>
          回到教師後台
        </Link>
      </div>
    </main>
  );
}
