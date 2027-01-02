import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

// Shapes the built site for Cloudflare Pages (aterus.pages.dev); vercel.ts holds the Vercel rules.
// Pages serves `x/index.html` at `/x/` and redirects `/x` there, but every link and canonical URL
// here has no trailing slash, so each nested index.html becomes `<dir>.html`, served at `/x`.
const marketingDir = NodePath.dirname(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)));
const dist = NodePath.join(marketingDir, "dist");

function flatten(dir) {
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const child = NodePath.join(dir, entry.name);
    flatten(child);
    const index = NodePath.join(child, "index.html");
    if (!NodeFS.existsSync(index)) continue;
    const target = `${child}.html`;
    if (NodeFS.existsSync(target)) {
      throw new Error(`Both ${index} and ${target} exist; the site cannot serve one URL for them.`);
    }
    NodeFS.renameSync(index, target);
    if (NodeFS.readdirSync(child).length === 0) NodeFS.rmdirSync(child);
  }
}
flatten(dist);

// curl | sh requires plain, uncompressed scripts with no cache across deploys.
let headers = `/install.sh
  Content-Type: text/x-shellscript; charset=utf-8
  Cache-Control: public, max-age=300

/install.ps1
  Content-Type: text/plain; charset=utf-8
  Cache-Control: public, max-age=300
`;

// The docs build writes its own header rules under /docs. Pages reads one file at the root,
// and `/docs/` became `/docs` above.
const docsHeaders = NodePath.join(dist, "docs", "_headers");
if (NodeFS.existsSync(docsHeaders)) {
  headers += `\n${NodeFS.readFileSync(docsHeaders, "utf8").replace(/^\/docs\/$/m, "/docs")}`;
  NodeFS.rmSync(docsHeaders);
}
NodeFS.writeFileSync(NodePath.join(dist, "_headers"), headers);

// /mobile is functions/mobile.ts: its destination depends on the User-Agent header.
NodeFS.writeFileSync(NodePath.join(dist, "_redirects"), "/app https://aterus-app.pages.dev 301\n");
