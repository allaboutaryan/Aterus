// One QR code in the desktop app serves both stores (vercel.ts holds the Vercel version of this
// redirect). iPadOS reports a Mac, so it gets /download.
const MOBILE_USER_AGENT = /iPhone|iPad|iPod|Android/;
const RELEASES = "https://github.com/allaboutaryan/Aterus/releases";

export const onRequest = ({ request }: { readonly request: Request }): Response => {
  const userAgent = request.headers.get("user-agent") ?? "";
  if (MOBILE_USER_AGENT.test(userAgent)) return Response.redirect(RELEASES, 302);
  return Response.redirect(new URL("/download", request.url).toString(), 302);
};
