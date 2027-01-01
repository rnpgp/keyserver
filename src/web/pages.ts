import type { RequestContext } from "../http/context";
import type { StatsRow } from "../store";
import type { KeySummaryView, SearchResults, UploadResult, VerifyResult } from "../service";
import {
  codeBlock,
  copyButton,
  keyCard,
  notice,
  searchForm,
  verifiedBadge,
} from "./components";
import { algorithmName, formatByteLimit, formatDate, formatFingerprint } from "./format";
import { arrowIcon, checkIcon, downloadIcon, shieldIcon, statusMark } from "./icons";
import { html, SafeHtml } from "./html";
import { renderDocument } from "./layout";
import { lensMotif } from "./lens";

function documentFor(
  ctx: RequestContext,
  options: {
    title: string;
    description: string;
    path: string;
    current?: "lookup" | "publish" | "docs" | null;
    noindex?: boolean;
    body: SafeHtml;
  },
): string {
  return renderDocument({
    ...options,
    origin: ctx.origin,
    serviceName: ctx.config.serviceName,
  });
}

export function renderLandingPage(ctx: RequestContext, stats: StatsRow): string {
  const body = html`
    <section class="hero" aria-labelledby="hero-title">
      <div class="container hero-grid">
        <div class="hero-copy">
          <p class="eyebrow">RNP KEY DIRECTORY · OPENPGP</p>
          <h1 id="hero-title" class="hero-title">A key directory built on <span class="hero-accent">confirmed addresses.</span></h1>
          <p class="hero-lede">Look up a verified OpenPGP key, publish your own, and confirm each address before it appears in search.</p>
          ${searchForm({
            id: "hero-search",
            live: true,
            resultsId: "lookup-results",
            label: "Search the directory",
            variant: "hero",
          })}
          <div class="register" data-lookup-region>
            <div class="register-head">
              <span class="mono-label">Live register</span>
              <span class="register-status" data-lookup-status>Ready</span>
            </div>
            <div class="register-body" id="lookup-results" data-lookup-results aria-live="polite">
              <p class="register-hint">Type an email, name, fingerprint prefix, or key ID. Results update as you type.</p>
            </div>
          </div>
          <dl class="ledger" aria-label="Directory totals">
            <div class="ledger-item"><dt>Keys indexed</dt><dd>${stats.keys}</dd></div>
            <div class="ledger-item"><dt>Verified UIDs</dt><dd>${stats.verified_uids}</dd></div>
            <div class="ledger-item"><dt>Format</dt><dd>OpenPGP v4 / v6</dd></div>
          </dl>
        </div>
        <aside class="hero-lens" data-lens aria-label="Keyline lens motif">
          <figure class="lens-figure">
            ${lensMotif()}
            <figcaption class="lens-caption"><span class="mono-label">Fig. 01</span> The RNP vesica as a key lens — forty hex marks, one fingerprint.</figcaption>
          </figure>
        </aside>
      </div>
    </section>

    <section class="workflow" aria-labelledby="workflow-title">
      <div class="container">
        <div class="section-head">
          <p class="eyebrow">How it works</p>
          <h2 id="workflow-title" class="section-title">Publish, confirm, then find.</h2>
          <p class="section-lede">Every verified address starts as a User ID in a public key and becomes searchable only after you open the link sent to it.</p>
        </div>
        <ol class="steps">
          <li class="step">
            <span class="step-num" aria-hidden="true">01</span>
            <h3 class="step-title">Publish your key</h3>
            <p>Upload an ASCII-armored or binary public key up to ${formatByteLimit(ctx.config.maxKeyBytes)}. Secret-key packets and malformed blocks are rejected before storage.</p>
            <a class="text-link" href="/publish">Publish a key ${arrowIcon("icon")}</a>
          </li>
          <li class="step">
            <span class="step-num" aria-hidden="true">02</span>
            <h3 class="step-title">Confirm each address</h3>
            <p>Each User ID with an email address gets a single-use link that expires in 24 hours. Open it to mark that address verified.</p>
          </li>
          <li class="step">
            <span class="step-num" aria-hidden="true">03</span>
            <h3 class="step-title">Find and download</h3>
            <p>Search matches verified emails, names, fingerprint prefixes, and key IDs. Download the exact key as .asc or .gpg.</p>
            <a class="text-link" href="/docs">Read the API docs ${arrowIcon("icon")}</a>
          </li>
        </ol>
      </div>
    </section>

    <section class="api-teaser" aria-labelledby="api-teaser-title">
      <div class="container api-grid">
        <div class="api-copy">
          <p class="eyebrow">Open endpoints</p>
          <h2 id="api-teaser-title" class="section-title">The same directory, from the terminal.</h2>
          <p class="section-lede">Search, download, and check totals over plain HTTP. No account is needed to look up a key.</p>
          <a class="text-link" href="/docs">Read the API docs ${arrowIcon("icon")}</a>
        </div>
        <div class="api-code">
          ${codeBlock(
            `curl -s "${ctx.origin}/api/keys/search?q=alice%40example.org"\n\ncurl -O "${ctx.origin}/keys/<FINGERPRINT>.asc"`,
            "Shell",
          )}
        </div>
      </div>
    </section>

    <section class="privacy-band" aria-label="Verification policy">
      <div class="container privacy-inner">
        ${shieldIcon("icon privacy-icon")}
        <p><strong>Unverified addresses stay private.</strong> A key can be downloaded by fingerprint as soon as it is published, but a User ID appears in search and on the key page only after its email address is confirmed.</p>
      </div>
    </section>`;

  return documentFor(ctx, {
    title: "RNP Keys — verified OpenPGP key directory",
    description:
      "Search verified OpenPGP public keys, publish your own key, and confirm each email address before it appears in results. A public key directory from the RNP project.",
    path: "/",
    current: "lookup",
    body,
  });
}

export interface SearchPageInput {
  rawQuery: string;
  results?: SearchResults;
  error?: { code: string; message: string };
}

export function renderSearchPage(ctx: RequestContext, input: SearchPageInput): string {
  let content: SafeHtml;
  if (input.error) {
    content = html`${notice(
      "error",
      "Search term not accepted",
      html`<p>${input.error.message}</p><p>Adjust the term above and search again.</p>`,
    )}`;
  } else if (!input.results) {
    content = html`<div class="empty-panel">
      <p class="mono-label">Start with what you know</p>
      <h2 class="panel-title">Search by verified email, name, fingerprint, or key ID.</h2>
      <ul class="hint-list">
        <li><span class="mono-label">Email</span> <code>alice@example.org</code> — matches a verified address exactly.</li>
        <li><span class="mono-label">Fingerprint</span> <code>73ED CC91</code> — matches the first 4 to 64 hex characters.</li>
        <li><span class="mono-label">Key ID</span> <code>0451 4096</code> — matches the 16-hex key ID prefix.</li>
        <li><span class="mono-label">Name</span> <code>Alice</code> — matches a verified User ID substring.</li>
      </ul>
      <p class="panel-note">Only verified User IDs are searchable. <a href="/publish">Publish a key</a> to add one.</p>
    </div>`;
  } else {
    const { results } = input;
    const count = results.results.length;
    const modeLabel =
      results.query.mode === "fingerprint"
        ? "Fingerprint or key ID match"
        : results.query.mode === "email"
          ? "Verified email match"
          : "Verified name match";
    const summary = html`<div class="results-head">
      <p class="eyebrow eyebrow-sm">${modeLabel}</p>
      <h2 class="results-title">${count === 0 ? "No keys found" : `${count} ${count === 1 ? "key" : "keys"} found`}</h2>
      <p class="results-query">for <code class="query-chip">${results.query.query}</code></p>
    </div>`;
    if (count === 0) {
      content = html`${summary}
        <div class="empty-panel">
          <p>No verified key matches <strong>${results.query.query}</strong>. Check the spelling, try a full fingerprint, or search a verified email address.</p>
          <p class="panel-note">Addresses appear only after their owner confirms them by email. Unverified addresses stay out of search. <a href="/publish">Publish a key</a> if you expected to find your own.</p>
        </div>`;
    } else {
      content = html`${summary}
        <div class="result-stack">${results.results.map((view) => keyCard(view))}</div>
        ${count >= results.limit
          ? html`<p class="result-limit">Showing the first ${results.limit} matches. Narrow the search with a full fingerprint, key ID, or exact email address.</p>`
          : null}`;
    }
  }

  const body = html`
    <section class="page-hero">
      <div class="container">
        <p class="eyebrow">Lookup</p>
        <h1 class="page-title">Search keys</h1>
        <p class="page-lede">Find OpenPGP keys by verified email address, name substring, fingerprint prefix (4 or more hex characters), or key ID.</p>
        ${searchForm({
          id: "search-page-input",
          value: input.rawQuery,
          variant: "page",
        })}
      </div>
    </section>
    <section class="page-section">
      <div class="container narrow">${content}</div>
    </section>`;

  return documentFor(ctx, {
    title: input.results ? "Search results — RNP Keys" : "Search — RNP Keys",
    description: "Search the RNP OpenPGP keyserver by verified email address, name, fingerprint prefix, or key ID.",
    path: "/search",
    current: "lookup",
    noindex: Boolean(input.results),
    body,
  });
}

export function renderKeyPage(ctx: RequestContext, view: KeySummaryView, uploadedAt: number, updatedAt: number): string {
  const primary = view.uids.find((uid) => uid.primary) ?? view.uids[0];
  const displayTitle = primary ? (primary.name ?? primary.email ?? primary.uid) : `Key ${view.key_id}`;
  const fp = view.fingerprint;
  const ascUrl = view.downloads.asc;
  const gpgUrl = view.downloads.gpg;

  const uidRows =
    view.uids.length > 0
      ? html`<ul class="uid-list uid-list-detail">${view.uids.map(
          (uid) => html`<li class="uid-row uid-row-detail">
            <div class="uid-main">
              <span class="uid-text">${uid.uid}</span>
              <span class="uid-meta">${uid.email ?? ""}${uid.verified_at !== null ? ` · confirmed ${formatDate(uid.verified_at)}` : ""}</span>
            </div>
            ${verifiedBadge("Verified address")}
          </li>`,
        )}</ul>`
      : html`<p class="empty-copy">This key is stored, but none of its User IDs has confirmed an email address yet. Only confirmed addresses are shown in search results and on this page. Publish the key again to send a new confirmation link to its addresses.</p>`;

  const body = html`
    <section class="page-hero key-hero">
      <div class="container">
        <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Look up</a> <span aria-hidden="true">/</span> <span aria-current="page">Key</span></nav>
        <p class="eyebrow">OPENPGP PUBLIC KEY · V${view.version} · ${algorithmName(view.algorithm).toUpperCase()}</p>
        <h1 class="page-title">${displayTitle}</h1>
        <div class="key-hero-meta">
          ${view.uids.length > 0
            ? html`${verifiedBadge(view.uids.length === 1 ? "Verified address" : `${view.uids.length} verified addresses`)}`
            : html`<span class="badge badge-pending">Awaiting verification</span>`}
          <span class="mono-note">${fp}</span>
        </div>
      </div>
    </section>
    <section class="page-section">
      <div class="container detail-grid">
        <div class="detail-main">
          <section class="panel" aria-labelledby="uids-heading">
            <h2 id="uids-heading" class="panel-title">Verified User IDs</h2>
            ${uidRows}
            <p class="panel-note">Unverified User IDs are not listed on public key pages.</p>
          </section>

          <section class="panel fingerprint-panel" aria-labelledby="fingerprint-heading">
            <div class="panel-head">
              <h2 id="fingerprint-heading" class="panel-title">Fingerprint</h2>
              ${copyButton(fp, "Copy fingerprint")}
            </div>
            <code class="fingerprint-block" data-fingerprint>${formatFingerprint(fp)}</code>
            <p class="panel-note">${view.version === 6 ? "SHA-256 of the version 6 public key packet · 64 hex characters." : "SHA-1 of the version 4 public key packet · 40 hex characters."}</p>
          </section>

          <section class="panel" aria-labelledby="downloads-heading">
            <h2 id="downloads-heading" class="panel-title">Download or import</h2>
            <div class="download-row">
              <a class="btn btn-primary" href="${ascUrl}" download>${downloadIcon("icon")} Download .asc</a>
              <a class="btn btn-ghost" href="${gpgUrl}" download>${downloadIcon("icon")} Download .gpg</a>
            </div>
            <p class="panel-note">.asc is ASCII-armored (<code>application/pgp-keys</code>). .gpg is the exact binary key (<code>application/octet-stream</code>). Both support ETag revalidation.</p>
            ${codeBlock(`curl -O "${ctx.origin}${ascUrl}"`, "Import with curl")}
          </section>
        </div>

        <aside class="detail-side">
          <section class="panel meta-panel" aria-labelledby="meta-heading">
            <h2 id="meta-heading" class="panel-title">Key details</h2>
            <dl class="key-meta">
              <div><dt>Key ID</dt><dd><code class="mono">${view.key_id}</code></dd></div>
              <div><dt>Fingerprint</dt><dd><code class="mono">${fp}</code></dd></div>
              <div><dt>Version</dt><dd>${view.version}</dd></div>
              <div><dt>Algorithm</dt><dd>${algorithmName(view.algorithm)} <span class="muted">(${view.algorithm})</span>${view.algorithm_source ? html`<br><span class="muted">${view.algorithm_source}</span>` : null}</dd></div>
              <div><dt>Created</dt><dd>${formatDate(view.created_at)}</dd></div>
              <div><dt>Published</dt><dd>${formatDate(uploadedAt)}</dd></div>
              ${updatedAt !== uploadedAt ? html`<div><dt>Updated</dt><dd>${formatDate(updatedAt)}</dd></div>` : null}
            </dl>
          </section>
          <section class="panel verify-note" aria-labelledby="verify-note-heading">
            <h2 id="verify-note-heading" class="panel-title">How verification works</h2>
            <p>Publishing a key only stores it. An address becomes verified when its owner opens the one-time link emailed to it. Search and this page show verified addresses only.</p>
          </section>
        </aside>
      </div>
    </section>`;

  return documentFor(ctx, {
    title: `${displayTitle} — RNP Keys`,
    description: `OpenPGP public key ${fp}${primary ? ` for ${primary.uid}` : ""}. Download the exact key as .asc or .gpg.`,
    path: `/keys/${fp}`,
    current: "lookup",
    body,
  });
}

export function renderNotFoundPage(ctx: RequestContext): string {
  const body = html`
    <section class="status-page">
      <div class="container narrow">
        <p class="eyebrow">404 · NOT FOUND</p>
        <h1 class="page-title">Not in the register.</h1>
        <p class="page-lede">That address does not match a page on ${ctx.config.serviceName}. Check the link, look up a key, or publish one.</p>
        ${searchForm({ id: "notfound-search", variant: "compact" })}
        <div class="status-actions">
          <a class="btn btn-primary" href="/">Look up a key</a>
          <a class="btn btn-ghost" href="/publish">Publish a key</a>
          <a class="btn btn-ghost" href="/docs">API docs</a>
        </div>
      </div>
    </section>`;
  return documentFor(ctx, {
    title: "Page not found — RNP Keys",
    description: "Page not found on the RNP OpenPGP keyserver.",
    path: "/",
    noindex: true,
    body,
  });
}

export interface ProblemPageOptions {
  eyebrow: string;
  title: string;
  message: string;
}

export function renderProblemPage(ctx: RequestContext, options: ProblemPageOptions): string {
  const body = html`
    <section class="status-page">
      <div class="container narrow">
        <p class="eyebrow">${options.eyebrow}</p>
        <h1 class="page-title">${options.title}</h1>
        <p class="page-lede">${options.message}</p>
        <div class="status-actions">
          <a class="btn btn-primary" href="/">Look up a key</a>
          <a class="btn btn-ghost" href="/publish">Publish a key</a>
          <a class="btn btn-ghost" href="/docs">API docs</a>
        </div>
      </div>
    </section>`;
  return documentFor(ctx, {
    title: `${options.title} — RNP Keys`,
    description: options.message,
    path: "/",
    noindex: true,
    body,
  });
}

function renderUploadResult(result: UploadResult): SafeHtml {
  const view = result.view;
  const verification = result.verification;

  let verifyMessage: string;
  if (verification.challenges === 0) {
    verifyMessage = "Every address on this key is already confirmed. No new email was needed.";
  } else if (verification.mail === "sent") {
    verifyMessage = `Verification email sent to ${verification.emails.join(", ")}. Open the one-time link to confirm each address.`;
  } else if (verification.mail === "partial") {
    verifyMessage = "Some verification emails could not be sent. Check the addresses and publish the key again to retry.";
  } else if (verification.mail === "failed") {
    verifyMessage = "The mail service rejected the verification email. Try publishing again later.";
  } else if (verification.devTokens) {
    verifyMessage = "Mail delivery is not configured on this instance. Use the development links below to confirm each address.";
  } else {
    verifyMessage = "Mail delivery is not configured on this instance. An operator must configure the EMAIL binding before addresses can be confirmed.";
  }

  const devLinks =
    verification.devTokens && result.challenges.length > 0
      ? html`<div class="dev-links">
          <p class="mono-label">Development verification links</p>
          <ul class="dev-link-list">${result.challenges.map(
            (challenge) => html`<li>
              <span class="mono-label">${challenge.email}</span>
              <a href="${challenge.url}">${challenge.url}</a>
            </li>`,
          )}</ul>
        </div>`
      : null;

  return html`<div class="result-panel">
    <div class="result-head">
      <span class="result-check" aria-hidden="true">${checkIcon("icon")}</span>
      <div>
        <p class="eyebrow eyebrow-sm">${result.created ? "KEY PUBLISHED" : "KEY UPDATED"}</p>
        <h2 class="result-title">${result.created ? "Key stored" : "Key stored again"} <span class="result-status">${result.created ? "Created" : "Updated"}</span></h2>
      </div>
    </div>
    <p class="result-text">Fingerprint <code class="mono">${formatFingerprint(view.fingerprint)}</code></p>
    <div class="result-actions">
      <a class="btn btn-primary btn-sm" href="${view.url}">View key</a>
      <a class="btn btn-ghost btn-sm" href="${view.downloads.asc}" download>${downloadIcon("icon")} <span>.asc</span></a>
      <a class="btn btn-ghost btn-sm" href="${view.downloads.gpg}" download>${downloadIcon("icon")} <span>.gpg</span></a>
      ${copyButton(view.fingerprint, "Copy fingerprint")}
    </div>
    <ul class="uid-list uid-list-compact">${result.uids.map(
      (uid) => html`<li class="uid-row">
        <span class="uid-text">${uid.uid}</span>
        ${uid.verified ? verifiedBadge("Verified") : html`<span class="badge badge-pending">Awaiting confirmation</span>`}
      </li>`,
    )}</ul>
    <div class="verification-box">
      <p class="mono-label">Verification</p>
      <p>${verifyMessage}</p>
      ${devLinks}
    </div>
  </div>`;
}

export interface PublishPageOptions {
  submittedText?: string;
  result?: UploadResult;
  error?: { message: string };
}

export function renderPublishPage(ctx: RequestContext, options: PublishPageOptions = {}): string {
  const maxLimit = formatByteLimit(ctx.config.maxKeyBytes);
  const body = html`
    <section class="page-hero">
      <div class="container">
        <p class="eyebrow">Publish</p>
        <h1 class="page-title">Publish your public key</h1>
        <p class="page-lede">Add your OpenPGP public key. We send a one-time link to each address in its User IDs so you can confirm them before they appear in search.</p>
      </div>
    </section>
    <section class="page-section">
      <div class="container publish-grid">
        <div class="publish-main">
          ${options.error
            ? notice("error", "Key not published", html`<p>${options.error.message}</p><p>Fix the input and try again.</p>`)
            : null}
          <form class="publish-form" method="post" action="/publish" enctype="multipart/form-data" data-publish-form data-max-key-bytes="${ctx.config.maxKeyBytes}">
            <div class="dropzone" data-dropzone>
              <input class="dropzone-input" id="key-file" name="key_file" type="file" accept=".asc,.gpg,.pgp,.pub,application/pgp-keys,application/octet-stream,text/plain" data-key-file>
              <label class="dropzone-label" for="key-file">
                <span class="dropzone-icon" aria-hidden="true">${arrowIcon("icon")}</span>
                <span class="dropzone-title">Drop a public key file here</span>
                <span class="dropzone-sub">or <span class="link-underline">choose a file</span> — ASCII-armored (.asc) or binary (.gpg, .pgp), up to ${maxLimit}</span>
                <span class="dropzone-file mono" data-file-name hidden></span>
              </label>
            </div>
            <p class="field-divider"><span>or paste an armored key</span></p>
            <div class="field">
              <label class="field-label" for="key-text">Armored public key</label>
              <textarea class="key-textarea" id="key-text" name="key_text" rows="9" spellcheck="false" autocomplete="off" placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----" data-key-text>${options.submittedText ?? ""}</textarea>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary" data-publish-submit>Publish key</button>
              <p class="form-hint">Only public keys are accepted. Secret keys are rejected.</p>
            </div>
            <div class="publish-result" data-publish-result aria-live="polite">${options.result ? renderUploadResult(options.result) : null}</div>
          </form>
        </div>
        <aside class="publish-side">
          <section class="panel">
            <h2 class="panel-title">What happens next</h2>
            <ol class="mini-steps">
              <li><span class="step-num" aria-hidden="true">01</span><div><strong>We store the public key.</strong> It is downloadable by fingerprint right away.</div></li>
              <li><span class="step-num" aria-hidden="true">02</span><div><strong>We email each address.</strong> Every User ID with an email address gets a single-use link valid for 24 hours.</div></li>
              <li><span class="step-num" aria-hidden="true">03</span><div><strong>You confirm the address.</strong> Confirmed addresses appear in search and on the key page.</div></li>
            </ol>
          </section>
          <section class="panel">
            <h2 class="panel-title">Accepted</h2>
            <ul class="check-list">
              <li>ASCII-armored or binary OpenPGP public keys</li>
              <li>Version 4 or 6 keys up to ${maxLimit}</li>
              <li>User IDs with an email address to confirm</li>
            </ul>
            <h2 class="panel-title panel-title-sub">Rejected</h2>
            <ul class="cross-list">
              <li>Secret-key packets or private key blocks</li>
              <li>Malformed packets, trailing data, or unknown packets</li>
              <li>Anything over the size limit</li>
            </ul>
          </section>
        </aside>
      </div>
    </section>`;

  return documentFor(ctx, {
    title: "Publish a public key — RNP Keys",
    description: "Publish an OpenPGP public key to keys.rnpgp.org and confirm its email addresses to make them searchable.",
    path: "/publish",
    current: "publish",
    body,
  });
}

export function renderVerifyConfirmPage(ctx: RequestContext, token: string): string {
  const body = html`
    <section class="status-page">
      <div class="container narrow">
        <p class="eyebrow">CONFIRM ADDRESS</p>
        <div class="status-head">${statusMark("success")}<h1 class="page-title">Confirm this email address?</h1></div>
        <p class="page-lede">Confirm that you control this address and want it shown with the published OpenPGP key. This action uses the one-time link once.</p>
        <form method="post" action="/verify">
          <input type="hidden" name="token" value="${token}">
          <div class="status-actions">
            <button type="submit" class="btn btn-primary">Confirm address</button>
          </div>
        </form>
        <p class="status-note">Opening this page does not confirm the address or consume the link.</p>
      </div>
    </section>`;
  return documentFor(ctx, {
    title: "Confirm address — RNP Keys",
    description: "Confirm an email address for an OpenPGP public key.",
    path: `/verify`,
    noindex: true,
    body,
  });
}

export function renderVerifyPage(ctx: RequestContext, result: VerifyResult): string {
  if (result.ok) {
    const fp = result.fingerprint;
    const body = html`
      <section class="status-page">
        <div class="container narrow">
          <p class="eyebrow">ADDRESS CONFIRMED</p>
          <div class="status-head">${statusMark("success")}<h1 class="page-title">Address verified.</h1></div>
          <p class="page-lede">You confirmed <strong>${result.email}</strong> for this key. The address now appears in search results and on the key page.</p>
          <div class="panel verify-summary">
            <p class="mono-label">Fingerprint</p>
            <code class="fingerprint-block">${formatFingerprint(fp)}</code>
            <p class="mono-label">Verified User IDs</p>
            <ul class="uid-list">${result.uids.map(
              (uid) => html`<li class="uid-row">
                <span class="uid-text">${uid.uid}</span>
                ${verifiedBadge("Verified address")}
              </li>`,
            )}</ul>
            <div class="status-actions">
              <a class="btn btn-primary" href="/keys/${fp}">View key</a>
              <a class="btn btn-ghost" href="/keys/${fp}.asc" download>${downloadIcon("icon")} Download .asc</a>
            </div>
          </div>
          <p class="status-note">This link works once and is now consumed. Publish the key again to send a fresh link.</p>
        </div>
      </section>`;
    return documentFor(ctx, {
      title: "Address verified — RNP Keys",
      description: "Email address confirmed for an OpenPGP public key.",
      path: `/verify`,
      noindex: true,
      body,
    });
  }

  let heading: string;
  if (result.code === "token_expired") heading = "This link has expired.";
  else if (result.code === "token_used") heading = "This link was already used.";
  else heading = "Verification link not recognized.";
  const body = html`
    <section class="status-page">
      <div class="container narrow">
        <p class="eyebrow">VERIFICATION</p>
        <div class="status-head">${statusMark("error")}<h1 class="page-title">${heading}</h1></div>
        <p class="page-lede">${result.message}</p>
        <div class="status-actions">
          <a class="btn btn-primary" href="/publish">Publish a key</a>
          <a class="btn btn-ghost" href="/">Look up a key</a>
          <a class="btn btn-ghost" href="/docs">API docs</a>
        </div>
      </div>
    </section>`;
  return documentFor(ctx, {
    title: "Verification problem — RNP Keys",
    description: "There was a problem with this verification link.",
    path: `/verify`,
    noindex: true,
    body,
  });
}

const SAMPLE_FINGERPRINT = "73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C";
const SAMPLE_KEY_ID = "0451409669FFDE3C";

export function renderDocsPage(ctx: RequestContext): string {
  const origin = ctx.origin;
  const service = ctx.config.serviceName;

  const healthSample = `{\n  "status": "ok",\n  "service": "${service}"\n}`;
  const statsSample = `{\n  "keys": 12,\n  "verified_uids": 9\n}`;
  const searchUrl = `${origin}/api/keys/search?q=alice@example.org`;
  const searchSample = `{\n  "query": "alice@example.org",\n  "mode": "email",\n  "limit": 50,\n  "count": 1,\n  "results": [\n    {\n      "fingerprint": "${SAMPLE_FINGERPRINT}",\n      "key_id": "${SAMPLE_KEY_ID}",\n      "version": 4,\n      "algorithm": 22,\n      "algorithm_name": "EdDSA",\n      "algorithm_source": null,\n      "created_at": 1577369391,\n      "uids": [\n        {\n          "uid": "Alice <alice@example.org>",\n          "name": "Alice",\n          "email": "alice@example.org",\n          "verified": true,\n          "primary": true,\n          "verified_at": 1767225600\n        }\n      ],\n      "downloads": {\n        "asc": "/keys/${SAMPLE_FINGERPRINT}.asc",\n        "gpg": "/keys/${SAMPLE_FINGERPRINT}.gpg"\n      },\n      "url": "/keys/${SAMPLE_FINGERPRINT}"\n    }\n  ]\n}`;
  const uploadSample = `{\n  "created": true,\n  "status": "created",\n  "fingerprint": "${SAMPLE_FINGERPRINT}",\n  "key_id": "${SAMPLE_KEY_ID}",\n  "version": 4,\n  "algorithm": 22,\n  "algorithm_name": "EdDSA",\n  "algorithm_source": null,\n  "created_at": 1577369391,\n  "uids": [\n    {\n      "uid": "Alice <alice@example.org>",\n      "name": "Alice",\n      "email": "alice@example.org",\n      "verified": false,\n      "primary": true\n    }\n  ],\n  "downloads": {\n    "asc": "/keys/${SAMPLE_FINGERPRINT}.asc",\n    "gpg": "/keys/${SAMPLE_FINGERPRINT}.gpg"\n  },\n  "url": "/keys/${SAMPLE_FINGERPRINT}",\n  "verification": {\n    "required": true,\n    "emails": ["alice@example.org"],\n    "challenges": 1,\n    "mail": "unconfigured",\n    "mail_available": false,\n    "sent": 0,\n    "failed": 0,\n    "dev_tokens": false\n  }\n}`;
  const verifySample = `{\n  "verified": true,\n  "email": "alice@example.org",\n  "fingerprint": "${SAMPLE_FINGERPRINT}",\n  "key_id": "${SAMPLE_KEY_ID}",\n  "uids": [\n    {\n      "uid": "Alice <alice@example.org>",\n      "name": "Alice",\n      "email": "alice@example.org"\n    }\n  ],\n  "url": "/keys/${SAMPLE_FINGERPRINT}",\n  "downloads": {\n    "asc": "/keys/${SAMPLE_FINGERPRINT}.asc",\n    "gpg": "/keys/${SAMPLE_FINGERPRINT}.gpg"\n  }\n}`;
  const errorSample = `{\n  "error": "secret_key_rejected",\n  "message": "The input contains a secret-key packet. Export only the public key and upload that instead."\n}`;

  const endpoint = (
    id: string,
    method: "GET" | "POST" | "DELETE",
    path: string,
    title: string,
    description: SafeHtml,
    examples: SafeHtml,
  ): SafeHtml => html`<section class="endpoint" id="${id}" aria-labelledby="${id}-title">
    <div class="endpoint-head">
      <span class="method method-${method.toLowerCase()}">${method}</span>
      <code class="endpoint-path">${path}</code>
    </div>
    <h3 id="${id}-title" class="endpoint-title">${title}</h3>
    <div class="endpoint-body">${description}</div>
    ${examples}
  </section>`;

  const body = html`
    <section class="page-hero docs-hero">
      <div class="container">
        <p class="eyebrow">API</p>
        <h1 class="page-title">Keyserver API</h1>
        <p class="page-lede">Public JSON endpoints for the ${service} directory. Searching and downloading need no account; deleting a key needs an operator bearer token.</p>
        <dl class="ledger docs-ledger">
          <div class="ledger-item"><dt>Base URL</dt><dd>${origin}</dd></div>
          <div class="ledger-item"><dt>Key limit</dt><dd>${formatByteLimit(ctx.config.maxKeyBytes)}</dd></div>
          <div class="ledger-item"><dt>Search cap</dt><dd>50 results</dd></div>
          <div class="ledger-item"><dt>Token life</dt><dd>24 hours, single use</dd></div>
        </dl>
      </div>
    </section>
    <section class="page-section">
      <div class="container docs-grid">
        <nav class="docs-toc panel" aria-label="On this page">
          <p class="mono-label">Endpoints</p>
          <ul class="toc-list">
            <li><a href="#health">Health</a></li>
            <li><a href="#stats">Stats</a></li>
            <li><a href="#search">Search</a></li>
            <li><a href="#key-detail">Key metadata</a></li>
            <li><a href="#download">Downloads</a></li>
            <li><a href="#hkp">HKP lookup</a></li>
            <li><a href="#vks">VKSM lookup</a></li>
            <li><a href="#upload">Upload</a></li>
            <li><a href="#verify-api">Verify token</a></li>
            <li><a href="#verify-page">Verify page</a></li>
            <li><a href="#delete">Delete key</a></li>
            <li><a href="#errors">Errors</a></li>
            <li><a href="#limits">Limits</a></li>
          </ul>
        </nav>
        <div class="docs-main">
          <section class="endpoint-group" aria-labelledby="public-heading">
            <h2 id="public-heading" class="docs-heading">Public read endpoints</h2>
            ${endpoint(
              "health",
              "GET",
              "/api/health",
              "Health check",
              html`<p>Returns service status and the configured service name. Use it for uptime probes.</p>`,
              html`${codeBlock(`curl -s "${origin}/api/health"`, "Shell")}${codeBlock(healthSample, "Response")}`,
            )}
            ${endpoint(
              "stats",
              "GET",
              "/api/stats",
              "Directory totals",
              html`<p>Counts stored keys and verified User IDs. Unverified User IDs are not counted.</p>`,
              html`${codeBlock(`curl -s "${origin}/api/stats"`, "Shell")}${codeBlock(statsSample, "Response")}`,
            )}
            ${endpoint(
              "search",
              "GET",
              "/api/keys/search?q=<term>",
              "Search keys",
              html`<p>The search mode is chosen from the shape of <code>q</code>:</p>
                <ul class="doc-list">
                  <li><strong>Fingerprint or key ID prefix</strong>: 4 to 64 hex characters. Matches the fingerprint prefix or key ID prefix.</li>
                  <li><strong>Verified email</strong>: contains <code>@</code>. Matches a verified email address exactly, case-insensitively.</li>
                  <li><strong>Verified name</strong>: anything else. Matches a substring of a verified User ID or name.</li>
                </ul>
                <p>Only verified User ID metadata is returned. Results are capped at 50. An empty or invalid query returns <code>400</code>.</p>`,
              html`${codeBlock(`curl -s "${searchUrl}"`, "Shell")}${codeBlock(searchSample, "Response")}`,
            )}
            ${endpoint(
              "key-detail",
              "GET",
              "/api/keys/<fingerprint>",
              "Key metadata",
              html`<p>Returns metadata, verified User IDs, download URLs, and the key page URL for a 40- or 64-character hex fingerprint. Case is ignored. The object includes <code>algorithm_name</code> and <code>algorithm_source</code>; draft post-quantum code points are marked <code>draft-ietf-openpgp-nist-bp-comp</code>. Unknown or malformed fingerprints return <code>404</code>.</p>`,
              html`${codeBlock(`curl -s "${origin}/api/keys/${SAMPLE_FINGERPRINT}"`, "Shell")}`,
            )}
            ${endpoint(
              "download",
              "GET",
              "/keys/<fingerprint>.asc  ·  /keys/<fingerprint>.gpg",
              "Download a key",
              html`<p><code>.asc</code> returns the ASCII-armored key with <code>Content-Type: application/pgp-keys</code>. <code>.gpg</code> returns the exact binary key with <code>Content-Type: application/octet-stream</code>. Both include an <code>ETag</code>; send <code>If-None-Match</code> to receive <code>304</code>. <code>HEAD</code> is supported.</p>`,
              html`${codeBlock(`curl -O "${origin}/keys/${SAMPLE_FINGERPRINT}.asc"\ncurl -O "${origin}/keys/${SAMPLE_FINGERPRINT}.gpg"`, "Shell")}`,
            )}
            ${endpoint(
              "hkp",
              "GET",
              "/pks/lookup?op=get&search=<fingerprint|keyid|email>",
              "HKP read lookup",
              html`<p>Read-only HKP endpoint for common OpenPGP clients. Send a <code>0x</code>-prefixed fingerprint or key ID, a verified email address, or <code>&lt;verified-email&gt;</code>. Returns an ASCII-armored key with <code>Content-Type: application/pgp-keys</code>. Email searches match verified addresses only. <code>op=index</code> is not supported (<code>501</code>); ambiguous searches return <code>404</code>.</p>`,
              html`${codeBlock(`curl "${origin}/pks/lookup?op=get&search=0x${SAMPLE_FINGERPRINT}"`, "Shell")}`,
            )}
            ${endpoint(
              "vks",
              "GET",
              "/vks/v1/by-fingerprint/<fp>  ·  /vks/v1/by-keyid/<keyid>  ·  /vks/v1/by-email/<email>",
              "VKSM read lookup",
              html`<p>VKSM-compatible read endpoints returning an ASCII-armored key with <code>Content-Type: application/pgp-keys</code>. Fingerprints are 40 or 64 hex characters, key IDs are 16 hex characters, and email lookups match verified addresses only. Unknown or malformed identifiers return <code>404</code>.</p>`,
              html`${codeBlock(`curl "${origin}/vks/v1/by-fingerprint/${SAMPLE_FINGERPRINT}"`, "Shell")}`,
            )}
          </section>

          <section class="endpoint-group" aria-labelledby="write-heading">
            <h2 id="write-heading" class="docs-heading">Upload and verification</h2>
            ${endpoint(
              "upload",
              "POST",
              "/api/keys",
              "Publish a public key",
              html`<p>Sends an ASCII-armored or binary OpenPGP public key. Accepted request content types:</p>
                <ul class="doc-list">
                  <li><code>application/json</code> with <code>{"key": "&lt;armored key&gt;"}</code></li>
                  <li><code>application/pgp-keys</code>, <code>text/plain</code>, or <code>application/octet-stream</code> with the armored or binary key as the raw body</li>
                </ul>
                <p>The key is validated structurally: secret-key packets, malformed blocks, too many User IDs, oversized or control-character User IDs, trailing bytes, and oversized keys are rejected. A new fingerprint returns <code>201</code>. Existing fingerprints are updated append-only: every existing packet must remain and only new signature packets (tag 2) may be added, otherwise <code>409 key_update_conflict</code> is returned and the stored key is unchanged. Confirmed addresses stay confirmed.</p>
                <p>For each distinct email address that still needs confirmation and has no live challenge, one 32-byte random token is generated. Only its SHA-256 hash is stored; the token expires after 24 hours and works once. When the <code>EMAIL</code> binding and <code>EMAIL_FROM</code> are configured, the verification link is emailed (using <code>PUBLIC_ORIGIN</code> when set) and no token appears in the response. When <code>ALLOW_DEV_TOKENS=true</code>, no <code>EMAIL</code> binding is configured, and <code>PUBLIC_ORIGIN</code> is unset, the response includes <code>verification_token</code>, <code>verification_url</code>, and <code>verifications</code> for local testing.</p>`,
              html`${codeBlock(`curl -X POST "${origin}/api/keys" \\\n  -H "Content-Type: application/pgp-keys" \\\n  --data-binary @alice-pub.asc`, "Shell")}${codeBlock(`curl -X POST "${origin}/api/keys" \\\n  -H "Content-Type: application/json" \\\n  -d '{"key":"-----BEGIN PGP PUBLIC KEY BLOCK-----\\n..."}'`, "Shell")}${codeBlock(uploadSample, "Response")}`,
            )}
            ${endpoint(
              "verify-api",
              "POST",
              "/api/verify",
              "Confirm an address",
              html`<p>Consumes a one-time verification token and marks the matching User IDs on the key as verified. Returns <code>200</code> on success; <code>400</code> for malformed, expired, or already-used tokens; <code>404</code> for an unrecognized token.</p>`,
              html`${codeBlock(`curl -X POST "${origin}/api/verify" \\\n  -H "Content-Type: application/json" \\\n  -d '{"token":"<TOKEN>"}'`, "Shell")}${codeBlock(verifySample, "Response")}`,
            )}
            ${endpoint(
              "verify-page",
              "GET",
              "/verify?token=<TOKEN>",
              "Verification page",
              html`<p>The link sent in verification email opens an HTML confirmation page. Submitting the form (POST to <code>/verify</code>) consumes the one-time token and shows the result; opening or prefetching the link does not consume it. Reusing the link returns a page explaining that the link was already used.</p>`,
              html`<p class="endpoint-note">GET renders the confirmation page; POST accepts the form field <code>token</code>. Tokens are consumed exactly once, whether submitted here or to <code>POST /api/verify</code>.</p>`,
            )}
          </section>

          <section class="endpoint-group" aria-labelledby="admin-heading">
            <h2 id="admin-heading" class="docs-heading">Operator endpoint</h2>
            ${endpoint(
              "delete",
              "DELETE",
              "/api/keys/<fingerprint>",
              "Delete a key",
              html`<p>Removes the key, all of its User IDs, and all verification challenges. Requires <code>Authorization: Bearer &lt;OPS_TOKEN&gt;</code>. When <code>OPS_TOKEN</code> is unset, every request is rejected; there is no fallback credential. Returns <code>200</code> on deletion, <code>401</code> when unauthorized, and <code>404</code> for an unknown fingerprint.</p>`,
              html`${codeBlock(`curl -X DELETE "${origin}/api/keys/${SAMPLE_FINGERPRINT}" \\\n  -H "Authorization: Bearer $OPS_TOKEN"`, "Shell")}${codeBlock(`{\n  "deleted": true,\n  "fingerprint": "${SAMPLE_FINGERPRINT}"\n}`, "Response")}`,
            )}
          </section>

          <section class="endpoint" id="errors" aria-labelledby="errors-title">
            <h2 id="errors-title" class="docs-heading">Errors</h2>
            <p>Every JSON error uses the same shape: a stable <code>error</code> code and a plain-language <code>message</code> that states the cause and the fix.</p>
            ${codeBlock(errorSample, "Error shape")}
            <div class="table-wrap">
              <table class="doc-table">
                <thead><tr><th scope="col">Code</th><th scope="col">Status</th><th scope="col">When</th></tr></thead>
                <tbody>
                  <tr><td><code>missing_query</code> / <code>invalid_query</code></td><td>400</td><td>Search term is empty, too long, or malformed.</td></tr>
                  <tr><td><code>invalid_armor</code> / <code>armor_crc_mismatch</code> / <code>not_openpgp</code></td><td>400</td><td>Input is not an OpenPGP public key, armor is malformed, or its CRC-24 checksum does not match.</td></tr>
                  <tr><td><code>secret_key_rejected</code></td><td>400</td><td>A secret-key packet or private key block was supplied.</td></tr>
                  <tr><td><code>invalid_packet</code> / <code>truncated_packet</code> / <code>trailing_garbage</code></td><td>400</td><td>Binary packet stream is malformed, cut short, or has extra bytes.</td></tr>
                  <tr><td><code>unsupported_key_version</code></td><td>400</td><td>Key packet is not version 4 or version 6.</td></tr>
                  <tr><td><code>invalid_key_packet</code> / <code>invalid_uid</code> / <code>unsupported_packet</code></td><td>400</td><td>Key material, User ID, or packet type failed structural validation.</td></tr>
                  <tr><td><code>key_too_large</code></td><td>413</td><td>Key exceeds the configured byte limit.</td></tr>
                  <tr><td><code>key_update_conflict</code></td><td>409</td><td>An update to an existing key removes existing packets or adds anything other than signature packets.</td></tr>
                  <tr><td><code>unsupported_media_type</code></td><td>415</td><td>Upload content type is not supported.</td></tr>
                  <tr><td><code>invalid_token</code></td><td>400 / 404</td><td>Token is malformed (<code>400</code>) or unrecognized (<code>404</code>).</td></tr>
                  <tr><td><code>token_expired</code> / <code>token_used</code></td><td>400</td><td>Token is past its 24-hour lifetime or was already consumed.</td></tr>
                  <tr><td><code>unauthorized</code></td><td>401</td><td>Missing or invalid operator bearer token.</td></tr>
                  <tr><td><code>not_found</code></td><td>404</td><td>No key matches that fingerprint.</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="endpoint" id="limits" aria-labelledby="limits-title">
            <h2 id="limits-title" class="docs-heading">Limits and security</h2>
            <ul class="doc-list">
              <li>Keys are capped at ${formatByteLimit(ctx.config.maxKeyBytes)} of binary key material.</li>
              <li>Search terms are capped at 200 characters; results stop at 50 keys.</li>
              <li>Verification tokens are 32 random bytes, stored only as SHA-256 hashes, single use, and valid for 24 hours.</li>
              <li>Public responses list verified User IDs only. User IDs without a confirmed address are omitted from search and key metadata.</li>
              <li>HTML output is escaped; responses send a strict Content-Security-Policy that allows only same-origin scripts, styles, and fonts.</li>
              <li>All SQL uses bound parameters. All database access lives in one store module.</li>
              <li>Public keys are public: anyone who knows a fingerprint can download the key.</li>
            </ul>
          </section>
        </div>
      </div>
    </section>`;

  return documentFor(ctx, {
    title: "API documentation — RNP Keys",
    description: "API reference for the RNP OpenPGP keyserver: search, key metadata, downloads, upload, email verification, and deletion.",
    path: "/docs",
    current: "docs",
    body,
  });
}
