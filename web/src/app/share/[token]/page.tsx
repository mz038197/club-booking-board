import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ui } from "@/app/ui";
import { getDeps } from "@/server/deps";
import { ROUTER_UNAVAILABLE_NOTICE } from "@/server/http/student-auth";
import { openShareLink } from "@/server/share-links";
import { ShareBoard } from "./share-board";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "預約看板｜社團教室出借看板",
  // The token is in the URL: keep it out of search engines and Referer headers.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * 學生分享連結 (ADR 0005): the read-only live 看板 of the link's 堂課, no login,
 * full 顯示名稱. Unknown / replaced / closed / expired links, and links whose 課堂 is
 * not 進行中 (ADR 0007) → 404 (./not-found.tsx). The router cannot answer → a retry notice.
 */
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const deps = await getDeps();
  const opening = await openShareLink(deps.db, deps.gateway, token, deps.now());
  if (!opening.ok && opening.reason === "unavailable") {
    return (
      <main style={{ maxWidth: 720, margin: "0 auto", padding: "32px 16px" }}>
        <div style={ui.card}>
          <h1 style={{ fontSize: 18, fontWeight: 600, margin: "0 0 4px" }}>暫時無法顯示看板</h1>
          <p style={{ ...ui.muted, margin: 0 }}>{ROUTER_UNAVAILABLE_NOTICE}</p>
        </div>
      </main>
    );
  }
  if (!opening.ok) notFound();
  return <ShareBoard token={token} title={opening.session.name} />;
}
