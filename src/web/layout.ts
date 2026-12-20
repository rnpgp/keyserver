import { githubIcon, symbolSvg, themeIcons, wordmarkSvg } from "./icons";
import { html, SafeHtml } from "./html";

export type NavSection = "lookup" | "publish" | "docs" | null;

export interface DocumentOptions {
  title: string;
  description: string;
  /** Canonical path for this page, e.g. "/publish". */
  path: string;
  origin: string;
  serviceName: string;
  current?: NavSection;
  noindex?: boolean;
  body: SafeHtml;
}

function navLink(href: string, label: string, active: boolean): SafeHtml {
  return html`<a class="nav-link${active ? " is-active" : ""}" href="${href}"${active ? html` aria-current="page"` : null}>${label}</a>`;
}

export function renderDocument(options: DocumentOptions): string {
  const canonical = `${options.origin}${options.path}`;
  const ogImage = `${options.origin}/assets/brand/og.png`;
  const year = new Date().getUTCFullYear();
  const current = options.current ?? null;
  const doc = html`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <script src="/theme.js"></script>
    <title>${options.title}</title>
    <meta name="description" content="${options.description}">
    <link rel="canonical" href="${canonical}">
    ${options.noindex ? html`<meta name="robots" content="noindex">` : null}
    <meta name="theme-color" content="#f8fbfe" media="(prefers-color-scheme: light)">
    <meta name="theme-color" content="#0b0e1a" media="(prefers-color-scheme: dark)">
    <link rel="icon" type="image/png" href="/favicon.png" sizes="32x32">
    <link rel="apple-touch-icon" href="/favicon-192x192.png">
    <link rel="sitemap" type="application/xml" href="/sitemap.xml">
    <link rel="preload" href="/fonts/ibm-plex-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="preload" href="/fonts/ibm-plex-sans-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="preload" href="/fonts/ibm-plex-mono-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/styles.css">
    <script src="/app.js" defer></script>
    <meta property="og:site_name" content="RNP Keys">
    <meta property="og:type" content="website">
    <meta property="og:title" content="${options.title}">
    <meta property="og:description" content="${options.description}">
    <meta property="og:url" content="${canonical}">
    <meta property="og:image" content="${ogImage}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${options.title}">
    <meta name="twitter:description" content="${options.description}">
    <meta name="twitter:image" content="${ogImage}">
  </head>
  <body>
    <a class="skip-link" href="#main">Skip to content</a>
    <header class="site-header">
      <div class="container header-inner">
        <a class="brand" href="/" aria-label="RNP keys home">
          ${symbolSvg("brand-symbol")}
          ${wordmarkSvg("brand-wordmark")}
          <span class="brand-slash" aria-hidden="true">/</span>
          <span class="brand-product">keys</span>
        </a>
        <nav class="site-nav" aria-label="Primary">
          ${navLink("/", "Look up", current === "lookup")}
          ${navLink("/publish", "Publish", current === "publish")}
          ${navLink("/docs", "API docs", current === "docs")}
          <a class="nav-icon" href="https://github.com/rnpgp/keyserver" rel="noopener" aria-label="keyserver source on GitHub">${githubIcon("icon")}</a>
          <button type="button" class="theme-toggle" data-theme-toggle aria-label="Theme: system. Activate to switch." title="Theme: system">
            ${themeIcons()}
          </button>
        </nav>
      </div>
    </header>
    <main id="main" tabindex="-1">
      ${options.body}
    </main>
    <footer class="site-footer">
      <div class="gradient-rule"></div>
      <div class="container footer-grid">
        <div class="footer-brand">
          <a class="footer-logo" href="/" aria-label="RNP keys home">
            <img src="/assets/brand/symbol.svg" alt="" width="46" height="28">
            ${wordmarkSvg("footer-wordmark")}
            <span class="brand-slash" aria-hidden="true">/</span>
            <span class="brand-product">keys</span>
          </a>
          <p class="footer-tagline">A public OpenPGP key directory from the RNP project. Confirmed addresses, exact downloads.</p>
          <p class="footer-service">${options.serviceName}</p>
        </div>
        <nav class="footer-col" aria-label="Keyserver">
          <h2 class="mono-label">Keyserver</h2>
          <ul class="footer-links">
            <li><a href="/">Look up a key</a></li>
            <li><a href="/publish">Publish a key</a></li>
            <li><a href="/docs">API docs</a></li>
            <li><a href="https://github.com/rnpgp/keyserver" rel="noopener">Source code</a></li>
          </ul>
        </nav>
        <nav class="footer-col" aria-label="RNP project">
          <h2 class="mono-label">RNP</h2>
          <ul class="footer-links">
            <li><a href="https://www.rnpgp.org/" rel="noopener">rnpgp.org</a></li>
            <li><a href="https://www.rnpgp.org/openpgp-keys/" rel="noopener">OpenPGP keys</a></li>
            <li><a href="https://github.com/rnpgp/rnp" rel="noopener">rnpgp/rnp</a></li>
            <li><a href="https://www.ribose.com/" rel="noopener">Ribose</a></li>
          </ul>
        </nav>
        <div class="footer-col">
          <h2 class="mono-label">Privacy</h2>
          <p class="footer-note">Public keys are public. Unverified addresses never appear in search results.</p>
        </div>
      </div>
      <div class="container footer-bottom">
        <p>© ${year} Ribose Group Inc. All rights reserved.</p>
        <p>RNP is developed by <a href="https://www.ribose.com/" rel="noopener">Ribose</a>.</p>
      </div>
    </footer>
  </body>
</html>`;
  return doc.value;
}
