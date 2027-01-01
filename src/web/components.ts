import type { KeySummaryView } from "../service";
import { algorithmName, formatDate, formatFingerprint } from "./format";
import { arrowIcon, checkIcon, copyIcon, downloadIcon, searchIcon } from "./icons";
import { html, SafeHtml } from "./html";

export interface SearchFormOptions {
  id: string;
  value?: string;
  live?: boolean;
  resultsId?: string;
  label?: string;
  placeholder?: string;
  variant?: "hero" | "page" | "compact";
}

export function searchForm(options: SearchFormOptions): SafeHtml {
  const label = options.label ?? "Search keys";
  const placeholder = options.placeholder ?? "Email, name, fingerprint, or key ID";
  const compact = options.variant === "compact";
  return html`<form class="search-form${compact ? " search-form-compact" : ""}" action="/search" method="get" role="search"${options.live ? html` data-lookup-form` : null}>
    <label class="field-label" for="${options.id}">${label}</label>
    <div class="search-field">
      <span class="search-field-icon" aria-hidden="true">${searchIcon("icon")}</span>
      <input class="search-input" id="${options.id}" name="q" type="search" value="${options.value ?? ""}" placeholder="${placeholder}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"${options.live ? html` data-lookup-input` : null}${options.live && options.resultsId ? html` aria-controls="${options.resultsId}"` : null}>
      <button type="submit" class="btn btn-primary search-submit">Look up</button>
    </div>
  </form>`;
}

export function verifiedBadge(label = "Verified"): SafeHtml {
  return html`<span class="badge badge-verified">${checkIcon("icon")}<span>${label}</span></span>`;
}

export function copyButton(value: string, label = "Copy", ariaLabel = "Copy fingerprint"): SafeHtml {
  return html`<button type="button" class="copy-button" data-copy="${value}" aria-label="${ariaLabel}">${copyIcon("icon")}<span data-copy-label aria-live="polite">${label}</span></button>`;
}

export function codeBlock(code: string, label = "Shell"): SafeHtml {
  return html`<div class="code-block">
    <div class="code-head">
      <span class="mono-label">${label}</span>
      <button type="button" class="copy-button copy-button-sm" data-copy-code aria-label="Copy code to clipboard">${copyIcon("icon")}<span data-copy-label aria-live="polite">Copy</span></button>
    </div>
    <pre class="code-pre"><code>${code}</code></pre>
  </div>`;
}

export function notice(kind: "error" | "success" | "info", title: string, body: SafeHtml): SafeHtml {
  return html`<div class="notice notice-${kind}" role="${kind === "error" ? "alert" : "status"}">
    <p class="notice-title">${title}</p>
    <div class="notice-body">${body}</div>
  </div>`;
}

export function keyCard(view: KeySummaryView): SafeHtml {
  const primary = view.uids.find((uid) => uid.primary) ?? view.uids[0];
  const title = primary ? (primary.name ?? primary.email ?? primary.uid) : `Key ${view.key_id}`;
  return html`<article class="key-card">
    <div class="key-card-main">
      <p class="eyebrow eyebrow-sm">OPENPGP PUBLIC KEY · V${view.version}</p>
      <h2 class="key-card-title"><a href="${view.url}">${title}</a></h2>
      ${view.uids.length > 0
        ? html`<ul class="uid-list">${view.uids.map(
            (uid) => html`<li class="uid-row"><span class="uid-text">${uid.uid}</span>${verifiedBadge("Verified address")}</li>`,
          )}</ul>`
        : html`<p class="key-card-empty">No confirmed addresses yet. Download this key by fingerprint.</p>`}
      <dl class="key-card-meta">
        <div><dt>Fingerprint</dt><dd><code class="mono fingerprint-inline">${formatFingerprint(view.fingerprint)}</code></dd></div>
        <div><dt>Key ID</dt><dd><code class="mono">${view.key_id}</code></dd></div>
        <div><dt>Created</dt><dd>${formatDate(view.created_at)}</dd></div>
        <div><dt>Algorithm</dt><dd>${algorithmName(view.algorithm)}${view.algorithm_source ? html` <span class="muted">(${view.algorithm_source})</span>` : null}</dd></div>
      </dl>
    </div>
    <div class="key-card-actions">
      <a class="btn btn-primary btn-sm" href="${view.url}">View key ${arrowIcon("icon")}</a>
      <a class="btn btn-ghost btn-sm" href="${view.downloads.asc}" download>${downloadIcon("icon")} <span>.asc</span></a>
      <a class="btn btn-ghost btn-sm" href="${view.downloads.gpg}" download>${downloadIcon("icon")} <span>.gpg</span></a>
    </div>
  </article>`;
}
