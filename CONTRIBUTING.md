# Contributing to the RNP Keyserver

Thanks for helping improve the keyserver for keys.rnpgp.org. This guide covers the local setup, required checks, and the conventions the codebase relies on.

## Before you start

- For anything beyond a small fix, open an issue first so the approach can be agreed on.
- Keep changes focused. One pull request should solve one problem and include its tests and documentation updates.
- Contributions are accepted under the project's [BSD-2-Clause license](LICENSE).

## Local setup and gates

Requires Node.js 22.13 or newer (Node 24 recommended).

```sh
npm install
npm run typecheck   # tsc --noEmit
npm test            # Vitest; real app + real migrations via node:sqlite
npm run build       # wrangler deploy --dry-run with wrangler.example.toml
```

All three commands must pass without Cloudflare credentials. CI runs the same gates on Node 22 and 24.

To run the Worker locally, apply migrations to the local D1 database and start Wrangler:

```sh
npx wrangler d1 migrations apply rnp-keyserver --local --config wrangler.example.toml
npm run dev
```

For local uploads without mail, set `ALLOW_DEV_TOKENS=true` in `.dev.vars` (gitignored). Never enable it in a deployed configuration.

## Architecture rules

- **Pure OpenPGP kernel.** `src/opengp/` must stay free of I/O and environment access; it validates and parses byte input. Keep it deterministic and testable directly.
- **Only the store writes SQL.** `src/store.ts` is the sole module containing SQL strings. All values are passed as bound parameters; never interpolate user input into SQL. Escape `LIKE` wildcards (`%`, `_`, `\`) with the existing helper.
- **Shared use cases.** Upload, verification, search, and key views live in `src/service.ts` so the JSON API and HTML pages behave identically.
- **Thin entrypoint.** `src/index.ts` delegates to `createApp(env).fetch`. Routing, security headers, and error shaping live in `src/app.ts` and `src/http/`.
- **Escaping HTML.** Build HTML with the `html` tagged template from `src/web/html.ts`, which escapes every interpolation. Only use `SafeHtml`/`trusted()` for static, developer-authored fragments. Never pass user input to `trusted()`.
- **No inline scripts or styles.** The Content-Security-Policy allows only same-origin scripts and styles. Put client code in `public/app.js` and `public/theme.js` and styles in `public/styles.css`. Preserve keyboard focus, reduced-motion handling, and dark mode (`rnp-theme` in `localStorage`).
- **No external requests.** Fonts and brand assets are self-hosted under `public/`. Do not add CDN links, analytics, or third-party requests.
- **No secrets or account IDs.** Use Wrangler secrets for `OPS_TOKEN`; keep example configs free of real account and database IDs.

## Testing

- Drive the real app through `createApp(env).fetch(...)` using `test/helpers.ts`. Tests apply the real SQL migration files to an in-memory `node:sqlite` database through the D1-compatible adapter.
- Do not mock or double kernel interfaces, the store, or handlers. Use synthetic keys built with `test/keybuilder.ts` for edge cases and the fixtures in `test/fixtures/` for real keys.
- The only permitted test double is a recording Email binding (an external service boundary), used to inspect verification messages.
- Cover invalid inputs, authentication failures, escaping, size limits, token expiry/reuse, and conditional requests when touching those areas.

## Frontend changes

- Follow the existing design tokens and brand assets in `public/` (IBM Plex Sans/Mono, brand blue `#1A7BEC`, teal `#00DFB7`, gold `#FFDC4A`, navy `#14172B`, light paper `#f8fbfe`, `.dark` mode).
- Keep pages server-rendered with progressive enhancement in `public/app.js`; forms must work without JavaScript where practical.
- Update the HTML/branding tests in `test/web.test.ts` when adding routes or copy that tests assert on.

## Documentation

Update `README.md` and `docs/deploy.md` (including the API reference) when you change routes, environment variables, response shapes, error codes, or deployment steps. The `/docs` page should stay consistent with `docs/deploy.md`.

## Commit and pull request style

- Use imperative subject lines ("Add …", "Fix …"), not past tense.
- Describe the behavior change and how you verified it.
- Note any migration or configuration changes explicitly.
