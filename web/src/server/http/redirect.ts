/** A redirect to `to` that sets each of `cookies` (full Set-Cookie lines). */
export function redirect(to: URL | string, cookies: string[] = [], status = 302): Response {
  const headers = new Headers({ location: to.toString() });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status, headers });
}
