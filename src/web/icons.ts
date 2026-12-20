import { html, SafeHtml, trusted } from "./html";

/** RNP vesica symbol in its brand colors. */
export function symbolSvg(className = ""): SafeHtml {
  return html`<svg class="${className}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 275.37 167.48" aria-hidden="true" focusable="false">
    <path fill="#ffdc4a" d="M95.79,83.73a95.44,95.44,0,0,1,31.82-71.27,83.73,83.73,0,1,0,0,142.54A95.44,95.44,0,0,1,95.79,83.73Z" transform="translate(0.08 0.01)"/>
    <path fill="#1a7bec" d="M179.46,83.73A95.44,95.44,0,0,1,147.6,155a83.73,83.73,0,1,0,0-142.54A95.44,95.44,0,0,1,179.46,83.73Z" transform="translate(0.08 0.01)"/>
    <path fill="#00dfb7" d="M167.49,83.73a83.57,83.57,0,0,0-29.87-64,83.59,83.59,0,0,0,0,128.09A83.57,83.57,0,0,0,167.49,83.73Z" transform="translate(0.08 0.01)"/>
  </svg>`;
}

/** RNP wordmark using currentColor. */
export function wordmarkSvg(className = ""): SafeHtml {
  return html`<svg class="${className}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 387.41 172.4" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M27.3,3.19,29.48,17C38.67,2.23,51,0,63.12,0S87.33,4.84,93.86,11.38L80.55,37.08a29.5,29.5,0,0,0-21.31-7.74c-15.5,0-29.71,8.23-29.71,30.27v62.92H0V3.19Z"/>
    <path d="M201.49,122.54V60.08c0-18.16-9.93-32-28.8-32-18.16,0-30.5,15.26-30.5,33.42v61H112.93V2.94h26.39l1.92,16.23C153.35,7.3,165.45,1.26,180.46,1.26c28.08,0,50.68,21.06,50.68,58.58v62.7Z"/>
    <path d="M258,172.4V3.19h27.6l1.94,16.46C296.72,6.34,312.71.54,326.24.54,363,.54,387.41,27.89,387.41,63s-21.87,62.44-60.17,62.44c-12.58,0-31.23-3.88-39.71-17v63.91ZM358,62.94C358,44.29,345.39,29,324.08,29s-33.84,15.3-33.84,33.89S304,96.83,324.13,96.83,358,81.63,358,62.94Z"/>
  </svg>`;
}

export function checkIcon(className = "icon"): SafeHtml {
  return html`<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 6 9 17l-5-5"/></svg>`;
}

export function copyIcon(className = "icon"): SafeHtml {
  return html`<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>`;
}

export function downloadIcon(className = "icon"): SafeHtml {
  return html`<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 19h14"/></svg>`;
}

export function arrowIcon(className = "icon"): SafeHtml {
  return html`<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14"/><path d="m13 5 7 7-7 7"/></svg>`;
}

export function searchIcon(className = "icon"): SafeHtml {
  return html`<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
}

export function githubIcon(className = "icon"): SafeHtml {
  return html`<svg class="${className}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>`;
}

export function themeIcons(): SafeHtml {
  return html`<span class="theme-icon theme-icon-light" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8"/></svg></span><span class="theme-icon theme-icon-dark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z"/></svg></span><span class="theme-icon theme-icon-system" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4.5" width="18" height="12" rx="1.5"/><path d="M9 20h6"/></svg></span>`;
}

/** Small lock glyph used in the privacy/verification note. */
export function shieldIcon(className = "icon"): SafeHtml {
  return html`<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3 4.5 6v6c0 4.5 3.2 7.6 7.5 9 4.3-1.4 7.5-4.5 7.5-9V6L12 3Z"/><path d="m8.5 12 2.4 2.4 4.6-4.8"/></svg>`;
}

export function statusMark(kind: "success" | "error"): SafeHtml {
  if (kind === "success") {
    return html`<span class="status-mark status-mark-success" aria-hidden="true">${checkIcon("icon")}</span>`;
  }
  return trusted(
    `<span class="status-mark status-mark-error" aria-hidden="true"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M12 7v6"/><path d="M12 17.2v.2"/><circle cx="12" cy="12" r="9"/></svg></span>`,
  );
}
