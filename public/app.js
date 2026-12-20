(() => {
  "use strict";

  const THEME_KEY = "rnp-theme";
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const CHECK_ICON =
    '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 6 9 17l-5-5"/></svg>';
  const COPY_ICON =
    '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
  const DOWNLOAD_ICON =
    '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 19h14"/></svg>';

  /* -------------------------------------------------------------------------
     Theme toggle (light → dark → system), same storage key as rnpgp.org
  ------------------------------------------------------------------------- */
  const themeToggle = document.querySelector("[data-theme-toggle]");

  const applyThemeMode = (mode) => {
    const dark = mode === "dark" || (mode === "system" && media.matches);
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.dataset.themeMode = mode;
    if (themeToggle) {
      themeToggle.setAttribute("aria-label", `Theme: ${mode}. Activate to switch.`);
      themeToggle.setAttribute("title", `Theme: ${mode}`);
    }
  };

  applyThemeMode(document.documentElement.dataset.themeMode || "system");

  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      const current = document.documentElement.dataset.themeMode || "system";
      const next = current === "light" ? "dark" : current === "dark" ? "system" : "light";
      try {
        if (next === "system") localStorage.removeItem(THEME_KEY);
        else localStorage.setItem(THEME_KEY, next);
      } catch {
        /* storage unavailable; the toggle still applies for this page */
      }
      applyThemeMode(next);
    });
  }

  media.addEventListener("change", () => {
    if ((document.documentElement.dataset.themeMode || "system") === "system") {
      applyThemeMode("system");
    }
  });

  window.addEventListener("storage", (event) => {
    if (event.key !== THEME_KEY && event.key !== null) return;
    let stored = "system";
    try {
      const value = localStorage.getItem(THEME_KEY);
      if (value === "light" || value === "dark") stored = value;
    } catch {
      stored = "system";
    }
    applyThemeMode(stored);
  });

  /* -------------------------------------------------------------------------
     Copy buttons (delegated so client-rendered buttons work too)
  ------------------------------------------------------------------------- */
  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement("textarea");
      area.className = "offscreen-input";
      area.value = text;
      area.setAttribute("readonly", "");
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      area.remove();
      return ok;
    }
  };

  document.addEventListener("click", async (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const button = target.closest("button[data-copy], button[data-copy-code]");
    if (!button) return;
    let text = "";
    if (button.hasAttribute("data-copy-code")) {
      const block = button.closest(".code-block");
      text = block && block.querySelector("code") ? block.querySelector("code").textContent || "" : "";
    } else {
      text = button.getAttribute("data-copy") || "";
    }
    if (!text) return;
    const ok = await copyText(text);
    if (!ok) return;
    const label = button.querySelector("[data-copy-label]");
    const original = label ? label.textContent : "Copy";
    button.dataset.copied = "true";
    if (label) label.textContent = "Copied";
    window.setTimeout(() => {
      delete button.dataset.copied;
      if (label) label.textContent = original;
    }, 1600);
  });

  /* -------------------------------------------------------------------------
     Helpers
  ------------------------------------------------------------------------- */
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const formatFingerprint = (fingerprint) => {
    const upper = String(fingerprint || "").toUpperCase();
    const groups = [];
    for (let i = 0; i < upper.length; i += 4) groups.push(upper.slice(i, i + 4));
    return groups.join(" ");
  };

  const formatBytes = (bytes) => {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    return `${bytes} B`;
  };

  const focusResult = (container) => {
    container.setAttribute("tabindex", "-1");
    container.focus({ preventScroll: true });
    container.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "nearest" });
  };

  /* -------------------------------------------------------------------------
     Landing live lookup register
  ------------------------------------------------------------------------- */
  const lookupForm = document.querySelector("[data-lookup-form]");
  if (lookupForm) {
    const input = lookupForm.querySelector("[data-lookup-input]");
    const results = document.querySelector("[data-lookup-results]");
    const status = document.querySelector("[data-lookup-status]");
    const lens = document.querySelector("[data-lens]");
    const hintText = "Type an email, name, fingerprint prefix, or key ID. Results update as you type.";

    let debounceTimer = 0;
    let controller = null;

    const setStatus = (text) => {
      if (status) status.textContent = text;
    };

    const resetRegister = () => {
      if (!results) return;
      results.replaceChildren(el("p", "register-hint", hintText));
      setStatus("Ready");
      if (lens) lens.classList.remove("is-scanning");
    };

    const renderLookupMessage = (message) => {
      if (!results) return;
      results.replaceChildren(el("p", "lookup-empty", message));
    };

    const renderLookupResults = (data, query) => {
      if (!results) return;
      results.replaceChildren();
      if (!data || !Array.isArray(data.results) || data.results.length === 0) {
        renderLookupMessage(
          `No verified keys match “${query}”. Try a full fingerprint or a verified email address.`,
        );
        return;
      }
      const shown = data.results.slice(0, 5);
      for (const key of shown) {
        const primary = key.uids && key.uids.length > 0 ? key.uids.find((uid) => uid.primary) || key.uids[0] : null;
        const row = document.createElement("a");
        row.className = "lookup-row";
        row.href = key.url || `/keys/${key.fingerprint}`;
        const main = el("span", "lookup-main");
        main.appendChild(
          el("span", "lookup-name", primary ? primary.name || primary.email || primary.uid : `Key ${key.key_id}`),
        );
        if (primary && primary.email) main.appendChild(el("span", "lookup-email", primary.email));
        const meta = el("span", "lookup-meta");
        const badge = el("span", "badge badge-verified");
        badge.innerHTML = CHECK_ICON;
        badge.appendChild(el("span", "", "Verified"));
        meta.appendChild(badge);
        const shortFp = formatFingerprint(String(key.fingerprint || "").slice(0, 16)) + "…";
        meta.appendChild(el("span", "lookup-fp", shortFp));
        row.append(main, meta);
        results.appendChild(row);
      }
      if (data.results.length > shown.length) {
        const more = el("a", "lookup-more", `View all ${data.results.length} results`);
        more.href = `/search?q=${encodeURIComponent(query)}`;
        results.appendChild(more);
      }
    };

    const performLookup = async (query) => {
      if (controller) controller.abort();
      controller = new AbortController();
      const active = controller;
      setStatus("Searching…");
      if (lens) lens.classList.add("is-scanning");
      try {
        const response = await fetch(`/api/keys/search?q=${encodeURIComponent(query)}`, {
          signal: active.signal,
          headers: { Accept: "application/json" },
        });
        if (active.signal.aborted) return;
        let data = null;
        try {
          data = await response.json();
        } catch {
          data = null;
        }
        if (!response.ok) {
          setStatus("Check the term");
          renderLookupMessage(
            (data && data.message) || "That search term could not be used. Adjust it and try again.",
          );
          return;
        }
        const count = Number(data.count || 0);
        setStatus(`${count} ${count === 1 ? "match" : "matches"}`);
        renderLookupResults(data, query);
      } catch (error) {
        if (error && error.name === "AbortError") return;
        setStatus("Unavailable");
        renderLookupMessage("Search could not reach the keyserver. Use the search page to try again.");
      } finally {
        if (lens && controller === active) lens.classList.remove("is-scanning");
      }
    };

    if (input) {
      input.addEventListener("input", () => {
        const value = input.value.trim();
        window.clearTimeout(debounceTimer);
        if (value.length === 0) {
          if (controller) controller.abort();
          resetRegister();
          return;
        }
        debounceTimer = window.setTimeout(() => performLookup(value), 220);
      });
      input.addEventListener("focus", () => {
        if (input.value.trim() && lens) lens.classList.add("is-scanning");
      });
    }
  }

  /* -------------------------------------------------------------------------
     Publish page: dropzone + fetch upload with server-rendered fallback
  ------------------------------------------------------------------------- */
  const publishForm = document.querySelector("[data-publish-form]");
  if (publishForm) {
    const fileInput = publishForm.querySelector("[data-key-file]");
    const textArea = publishForm.querySelector("[data-key-text]");
    const submitButton = publishForm.querySelector("[data-publish-submit]");
    const resultRegion = publishForm.querySelector("[data-publish-result]");
    const dropzone = publishForm.querySelector("[data-dropzone]");
    const fileName = publishForm.querySelector("[data-file-name]");
    const maxKeyBytes = Number(publishForm.getAttribute("data-max-key-bytes") || 1048576);

    const showFileName = () => {
      if (!fileName || !fileInput) return;
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        fileName.textContent = "";
        fileName.hidden = true;
        return;
      }
      fileName.textContent = `${file.name} · ${formatBytes(file.size)}`;
      fileName.hidden = false;
    };

    if (fileInput) {
      fileInput.addEventListener("change", showFileName);
    }

    if (dropzone && fileInput) {
      const setDrag = (on) => dropzone.classList.toggle("is-dragover", on);
      ["dragenter", "dragover"].forEach((name) =>
        dropzone.addEventListener(name, (event) => {
          event.preventDefault();
          setDrag(true);
        }),
      );
      ["dragleave", "dragend"].forEach((name) =>
        dropzone.addEventListener(name, (event) => {
          event.preventDefault();
          setDrag(false);
        }),
      );
      dropzone.addEventListener("drop", (event) => {
        event.preventDefault();
        setDrag(false);
        const files = event.dataTransfer && event.dataTransfer.files;
        if (files && files.length > 0) {
          fileInput.files = files;
          showFileName();
        }
      });
    }

    const renderError = (message) => {
      if (!resultRegion) return;
      resultRegion.replaceChildren();
      const notice = el("div", "notice notice-error");
      notice.setAttribute("role", "alert");
      notice.appendChild(el("p", "notice-title", "Key not published"));
      const body = el("div", "notice-body");
      body.appendChild(el("p", "", message));
      body.appendChild(el("p", "", "Fix the input and try again."));
      notice.appendChild(body);
      resultRegion.appendChild(notice);
      focusResult(resultRegion);
    };

    const verificationMessage = (verification) => {
      if (!verification) return "";
      if (!verification.required || Number(verification.challenges) === 0) {
        return "Every address on this key is already confirmed. No new email was needed.";
      }
      const emails = Array.isArray(verification.emails) ? verification.emails.join(", ") : "";
      if (verification.mail === "sent") {
        return `Verification email sent to ${emails}. Open the one-time link to confirm each address.`;
      }
      if (verification.mail === "partial") {
        return "Some verification emails could not be sent. Check the addresses and publish the key again to retry.";
      }
      if (verification.mail === "failed") {
        return "The mail service rejected the verification email. Try publishing again later.";
      }
      if (verification.dev_tokens) {
        return "Mail delivery is not configured on this instance. Use the development links below to confirm each address.";
      }
      return "Mail delivery is not configured on this instance. An operator must configure the EMAIL binding before addresses can be confirmed.";
    };

    const renderSuccess = (body) => {
      if (!resultRegion) return;
      resultRegion.replaceChildren();
      const panel = el("div", "result-panel");
      const head = el("div", "result-head");
      const check = el("span", "result-check");
      check.setAttribute("aria-hidden", "true");
      check.innerHTML = CHECK_ICON;
      const headText = el("div");
      headText.appendChild(el("p", "eyebrow eyebrow-sm", body.created ? "KEY PUBLISHED" : "KEY UPDATED"));
      const title = el("h2", "result-title");
      title.appendChild(document.createTextNode(body.created ? "Key stored " : "Key stored again "));
      title.appendChild(el("span", "result-status", body.created ? "Created" : "Updated"));
      headText.appendChild(title);
      head.append(check, headText);
      panel.appendChild(head);

      const fpLine = el("p", "result-text");
      fpLine.appendChild(document.createTextNode("Fingerprint "));
      fpLine.appendChild(el("code", "mono", formatFingerprint(body.fingerprint)));
      panel.appendChild(fpLine);

      const actions = el("div", "result-actions");
      const viewLink = el("a", "btn btn-primary btn-sm", "View key");
      viewLink.href = body.url || `/keys/${body.fingerprint}`;
      actions.appendChild(viewLink);
      const asc = el("a", "btn btn-ghost btn-sm");
      asc.href = (body.downloads && body.downloads.asc) || `/keys/${body.fingerprint}.asc`;
      asc.setAttribute("download", "");
      asc.innerHTML = DOWNLOAD_ICON;
      asc.appendChild(el("span", "", ".asc"));
      actions.appendChild(asc);
      const gpg = el("a", "btn btn-ghost btn-sm");
      gpg.href = (body.downloads && body.downloads.gpg) || `/keys/${body.fingerprint}.gpg`;
      gpg.setAttribute("download", "");
      gpg.innerHTML = DOWNLOAD_ICON;
      gpg.appendChild(el("span", "", ".gpg"));
      actions.appendChild(gpg);
      const copy = el("button", "copy-button");
      copy.type = "button";
      copy.setAttribute("data-copy", body.fingerprint);
      copy.setAttribute("aria-label", "Copy fingerprint");
      copy.innerHTML = COPY_ICON;
      const copyLabel = el("span", "", "Copy fingerprint");
      copyLabel.setAttribute("data-copy-label", "");
      copyLabel.setAttribute("aria-live", "polite");
      copy.appendChild(copyLabel);
      actions.appendChild(copy);
      panel.appendChild(actions);

      const uidList = el("ul", "uid-list uid-list-compact");
      for (const uid of body.uids || []) {
        const item = el("li", "uid-row");
        item.appendChild(el("span", "uid-text", uid.uid));
        if (uid.verified) {
          const badge = el("span", "badge badge-verified");
          badge.innerHTML = CHECK_ICON;
          badge.appendChild(el("span", "", "Verified"));
          item.appendChild(badge);
        } else {
          item.appendChild(el("span", "badge badge-pending", "Awaiting confirmation"));
        }
        uidList.appendChild(item);
      }
      panel.appendChild(uidList);

      const verificationBox = el("div", "verification-box");
      verificationBox.appendChild(el("p", "mono-label", "Verification"));
      verificationBox.appendChild(el("p", "", verificationMessage(body.verification)));
      if (Array.isArray(body.verifications) && body.verifications.length > 0) {
        const dev = el("div", "dev-links");
        dev.appendChild(el("p", "mono-label", "Development verification links"));
        const list = el("ul", "dev-link-list");
        for (const item of body.verifications) {
          const li = el("li");
          li.appendChild(el("span", "mono-label", item.email));
          const link = el("a", "", item.url);
          link.href = item.url;
          li.appendChild(link);
          list.appendChild(li);
        }
        dev.appendChild(list);
        verificationBox.appendChild(dev);
      }
      panel.appendChild(verificationBox);
      resultRegion.appendChild(panel);
      focusResult(resultRegion);
    };

    publishForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!resultRegion) return;
      const file = fileInput && fileInput.files && fileInput.files[0];
      const text = textArea ? textArea.value : "";

      let requestInit;
      if (file && file.size > 0) {
        if (file.size > maxKeyBytes) {
          renderError(
            `That file is ${formatBytes(file.size)}, larger than the ${formatBytes(maxKeyBytes)} limit. Export a smaller public key and try again.`,
          );
          return;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        requestInit = {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream", Accept: "application/json" },
          body: bytes,
        };
      } else if (text.trim().length > 0) {
        requestInit = {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ key: text }),
        };
      } else {
        renderError("Choose a public key file or paste an armored public key.");
        if (textArea) textArea.focus();
        return;
      }

      const originalLabel = submitButton ? submitButton.textContent : "";
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Publishing…";
        submitButton.setAttribute("aria-busy", "true");
      }
      try {
        const response = await fetch("/api/keys", requestInit);
        let data = null;
        try {
          data = await response.json();
        } catch {
          data = null;
        }
        if (response.ok && data) {
          renderSuccess(data);
        } else if (data && typeof data.message === "string") {
          renderError(data.message);
        } else if (response.status === 413) {
          renderError("That key is larger than the size limit. Export a smaller public key and try again.");
        } else {
          renderError("The key could not be published. Check the input and try again.");
        }
      } catch {
        renderError("The keyserver could not be reached. Check your connection and try again.");
      } finally {
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.removeAttribute("aria-busy");
          submitButton.textContent = originalLabel || "Publish key";
        }
      }
    });
  }
})();
