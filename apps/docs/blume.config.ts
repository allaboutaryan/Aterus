import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");

// The sidebar follows the "Documentation index" section of README.md.
function sidebarFromReadme() {
  const readme = NodeFS.readFileSync(NodePath.join(DOCS_ROOT, "README.md"), "utf8");
  const groups: { label: string; items: string[] }[] = [];
  let inIndex = false;
  for (const rawLine of readme.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^##\s+Documentation index$/i.test(line)) {
      inIndex = true;
      continue;
    }
    if (!inIndex) continue;
    if (/^##\s/.test(line)) break;
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading?.[1]) {
      groups.push({ label: heading[1], items: [] });
      continue;
    }
    const slug = /^-\s+\[[^\]]+\]\(\.\/([^)#]+)\.md/.exec(line)?.[1];
    if (slug) groups.at(-1)?.items.push(`/${slug}`);
  }
  return ["/", ...groups];
}

export default defineConfig({
  title: "Aterus Docs",
  description:
    "How to install, use, and run Aterus, the open-source control plane for coding agents.",
  logo: { image: "/logo.svg", text: "Aterus", href: "https://aterus.pages.dev" },
  github: { owner: "allaboutaryan", repo: "Aterus", dir: "apps/docs" },
  theme: { mode: "dark", toggle: false },
  content: { root: DOCS_ROOT },
  navigation: {
    sidebar: sidebarFromReadme(),
    actions: [{ href: "https://aterus.pages.dev/download", label: "Download" }],
    // The footer lists GitHub as a text link, like aterus.pages.dev.
    repo: false,
  },
  // Mirrors the aterus.pages.dev footer in apps/marketing/src/layouts/Layout.astro.
  footer: {
    copyright: `© ${new Date().getFullYear()} Aterus · MIT licensed`,
    links: [
      { label: "GitHub", href: "https://github.com/allaboutaryan/Aterus" },
      { label: "Discussions", href: "https://github.com/allaboutaryan/Aterus/discussions" },
      { label: "Download", href: "https://aterus.pages.dev/download" },
      {
        label: "iOS app",
        href: "https://github.com/allaboutaryan/Aterus/releases",
      },
      {
        label: "Android app",
        href: "https://github.com/allaboutaryan/Aterus/releases",
      },
      { label: "Terms", href: "https://aterus.pages.dev/terms-of-service" },
      { label: "Privacy", href: "https://aterus.pages.dev/privacy-policy" },
      { label: "Security", href: "https://aterus.pages.dev/security-policy" },
    ],
  },
  ai: { openInChat: false },
  feedback: false,
  // apps/marketing serves the site-wide robots.txt.
  seo: { robots: false },
  // Served from apps/marketing's output at aterus.pages.dev/docs.
  deployment: { site: "https://aterus.pages.dev", base: "/docs" },
});
