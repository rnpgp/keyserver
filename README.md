# RNP Keyserver

Public OpenPGP keyserver and portal for [keys.rnpgp.org](https://keys.rnpgp.org), built as a Cloudflare Worker with D1 and a server-rendered RNP-branded frontend.

- Validates OpenPGP public keys structurally before storing them: ASCII armor with CRC-24, old- and new-format binary packets, public key/subkey/User ID parsing, v4/v6 fingerprint and key ID extraction, secret-key rejection, size limits, User ID limits, and trailing-garbage checks. Classical and post-quantum public key material is checked per algorithm, including RFC 9980 code points 30-36 and the draft-ietf-openpgp-nist-bp-comp code points 37-44 (marked as draft in API and portal metadata). Unknown algorithms remain accepted as opaque material.
- Verifies email addresses with one-time, hashed, 24-hour tokens sent through Cloudflare's Email binding. Opening a verification link shows a confirmation form; submitting it consumes the token. Only verified User IDs appear in search results and public key metadata.
- Serves `.asc` (ASCII-armored, `application/pgp-keys`) and `.gpg` (exact binary, `application/octet-stream`) downloads with ETag/304 and HEAD support. Dynamic responses default to `Cache-Control: no-store`, and all responses carry CSP, COOP/CORP, `X-Permitted-Cross-Domain-Policies: none`, `Referrer-Policy: no-referrer`, and HSTS.
- Includes a server-rendered frontend with progressive enhancement: live lookup, search, key detail pages, publish flow, verification pages, API docs, and a strict Content-Security-Policy.

## Revocation publication

Publish a revoked key by uploading the updated transferable public key block containing the key revocation signature through `POST /api/keys`. The complete binary key block is stored and served unchanged. There is no separate detached-revocation submission endpoint because no standard keyserver revocation API exists yet; unverified User IDs stay hidden from search while the updated key remains downloadable by fingerprint.

Updates to an existing fingerprint are append-only: existing packets and signatures must remain, and only new signature packets may be added. Removing packets (for example reverting a revocation), replacing key material, or injecting a new User ID or subkey returns `409 key_update_conflict`.

## Requirements

- Node.js 22.13 or newer (Node 24 recommended). Tests use the built-in `node:sqlite` module through a thin D1-compatible adapter, so no native SQLite dependency is needed.
- No Cloudflare credentials are required for typechecking, tests, or the deploy dry-run.

## Quick start

```sh
npm install
npm run typecheck
npm test
npm run build
```

`npm run build` runs `wrangler deploy --dry-run` against `wrangler.example.toml` and writes the dry-run bundle to `dist/`.

To run the Worker locally:

```sh
npx wrangler d1 migrations apply rnp-keyserver --local --config wrangler.example.toml
npx wrangler dev --config wrangler.example.toml
```

For local verification without a mail binding, set `ALLOW_DEV_TOKENS = "true"` in a local config and leave `PUBLIC_ORIGIN` unset; the upload response then includes `verification_token` and `verification_url`. Never set `ALLOW_DEV_TOKENS` in production. In production, set `PUBLIC_ORIGIN` (for example `https://keys.rnpgp.org`) so verification links use the canonical origin and dev tokens stay disabled.

## Self-hosting

Scaffold an instance config and follow [docs/deploy.md](docs/deploy.md):

```sh
npm run instance:new -- my-keys
```

The guide covers the Worker and D1 setup, migrations, `OPS_TOKEN`, the optional `EMAIL` binding and `EMAIL_FROM`, custom domains and DNS, backup, privacy and abuse posture, and the complete API reference.

## Repository layout

| Path | Purpose |
| --- | --- |
| `src/opengp/` | Pure TypeScript OpenPGP kernel: armor/CRC-24, base64, packet scanning, public key parsing and validation, armor encoding. No I/O. |
| `src/domain/` | Request-independent helpers: search query normalization, token generation/hashing, fingerprints, errors. |
| `src/store.ts` | The only module containing SQL. All queries use bound parameters. |
| `src/service.ts` | Use cases shared by the JSON API and HTML pages: upload, verification, search, key views. |
| `src/api/handlers.ts` | JSON API, downloads, and operator delete handlers. |
| `src/web/` | Server-rendered HTML: escaping template, layout, brand icons, Keyline Lens motif, pages, and HTML route handlers. |
| `src/app.ts`, `src/index.ts` | Route table, security headers, error handling, and the thin Worker entrypoint. |
| `migrations/` | D1 SQL migrations (`0001_init.sql`). |
| `public/` | Static assets served by Wrangler: `styles.css`, `app.js`, `theme.js`, self-hosted IBM Plex fonts (with their SIL OFL license in `fonts/OFL.txt`), favicons, brand SVGs/OG image, and `_headers` for static-asset security and cache headers. |
| `test/` | Vitest suites driving the real app through `app.fetch` against real migrations via `node:sqlite`. |
| `scripts/instance-new.mjs` | Instance configuration scaffolder. |
| `docs/deploy.md` | Deployment, operations, and API reference. |

## API summary

- `GET /api/health` — `{ status: "ok", service }`
- `GET /api/stats` — counts of keys and verified User IDs
- `GET /api/keys/search?q=` — search by verified email, name substring, fingerprint prefix (4-64 hex), or key ID prefix (capped at 50 results)
- `GET /api/keys/:fingerprint` — key metadata and verified User IDs; includes `algorithm_name` and `algorithm_source` (RFC 9980, draft-ietf-openpgp-nist-bp-comp, or null)
- `GET /keys/:fingerprint.asc` / `.gpg` — downloads with ETag, `If-None-Match`, and HEAD
- `GET /pks/lookup?op=get&search=` — read-only HKP lookup by fingerprint, key ID, or verified email; returns an ASCII-armored key (`application/pgp-keys`). `GET /pks/lookup?op=index&search=` returns the machine-readable HKP index (`text/plain`). `POST /pks/add` accepts form-encoded `keytext` uploads through the same validation and email-verification flow as `POST /api/keys`, without returning verification tokens.
- `GET /vks/v1/by-fingerprint/:fingerprint`, `/vks/v1/by-keyid/:keyid`, `/vks/v1/by-email/:email` — VKSM-compatible read endpoints returning an ASCII-armored key
- `POST /api/keys` — upload an armored or binary public key
- `POST /api/verify` — consume a one-time verification token
- `DELETE /api/keys/:fingerprint` — operator delete with `Authorization: Bearer <OPS_TOKEN>`

Full request and response documentation is in [docs/deploy.md](docs/deploy.md#9-api-reference) and on the `/docs` page of a running instance.

## Testing approach

Tests run the real app through `app.fetch` and real SQL migrations applied to an in-memory `node:sqlite` database via a thin D1-compatible adapter. There are no mocks of the OpenPGP kernel or store. The only test double is a recording Email binding used to inspect outbound verification messages.

## Project

- License: [BSD-2-Clause](LICENSE)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
- Security policy: [SECURITY.md](SECURITY.md)
- RNP project: <https://www.rnpgp.org/>
