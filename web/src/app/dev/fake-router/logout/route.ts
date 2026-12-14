import { isProduction } from "@/server/router-gateway/fake";

export const dynamic = "force-dynamic";

/**
 * Stand-in for the router's end-session endpoint while ROUTER_GATEWAY=fake: it has no Router
 * Sign-in or Google to end, so it only sends the browser back to `post_logout_redirect_uri` on
 * this app. Never served in production or with the real gateway.
 */
export async function GET(req: Request): Promise<Response> {
  if (process.env.ROUTER_GATEWAY !== "fake" || isProduction(process.env)) {
    return new Response("Not Found", { status: 404 });
  }
  const back = new URL(req.url).searchParams.get("post_logout_redirect_uri");
  const here = new URL(req.url).origin;
  if (!back || !URL.canParse(back) || new URL(back).origin !== here) {
    return new Response("Not Found", { status: 404 });
  }
  return Response.redirect(back, 303);
}
