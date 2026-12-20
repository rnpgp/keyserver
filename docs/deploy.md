# Deploying the RNP Keyserver

This guide covers deploying and operating a keyserver instance on Cloudflare Workers with D1, including the optional Email binding, custom domains, backup, privacy and abuse posture, and the API reference.

No account IDs, database IDs, or secrets are committed to this repository. Everything instance-specific lives in your Wrangler config or in Wrangler secrets.

## Prerequisites

- Node.js 22.13+ and npm.
- A Cloudflare account with Workers and D1 enabled.
- Wrangler is installed as a dev dependency. Use `npx wrangler` or `npm run dev` / `npm run build` from the repository root.

## 1. Create the instance configuration

Start from the sample or scaffold a named instance:

```sh
npm run instance:new -- keys-example
```

The script writes `instances/keys-example/wrangler.toml` (the `instances/` directory is gitignored) by copying `wrangler.example.toml` and setting `name` and `database_name` to `keys-example`. It refuses to overwrite an existing file.

If you prefer one config at the repository root, copy the sample manually:

```sh
cp wrangler.example.toml wrangler.toml
```

Relevant fields:

- `name` — the Worker name.
- `main = "src/index.ts"` — the Worker entrypoint.
- `[assets] directory = "./public"` — static files (CSS, client scripts, fonts, brand assets) served by Cloudflare; every other path falls through to the Worker.
- `[[d1_databases]] binding = "DB"` — the D1 binding.
- `compatibility_date` — keep it current for the features you deploy.

## 2. Create and migrate the D1 database

```sh
npx wrangler d1 create keys-example
```

Paste the printed `database_id` (a UUID) into your Wrangler config in place of the all-zero placeholder. Then apply the migration:

```sh
# Local development database
npx wrangler d1 migrations apply keys-example --local --config instances/keys-example/wrangler.toml

# Production database
npx wrangler d1 migrations apply keys-example --remote --config instances/keys-example/wrangler.toml
```

Migration `migrations/0001_init.sql` creates:

- `keys` — fingerprint (primary key), key ID, version, algorithm, key creation timestamp, binary key material, upload and update timestamps.
- `uids` — User ID rows per key with parsed email and name, `verified`/`verified_at`, and `is_primary`.
- `verification_challenges` — SHA-256 token hash, fingerprint, email, UID, `expires_at`, `consumed_at`, `created_at`.

## 3. Configure secrets and variables

### Operator token (`OPS_TOKEN`)

`OPS_TOKEN` authorizes `DELETE /api/keys/:fingerprint`. Store it as a Wrangler secret:

```sh
npx wrangler secret put OPS_TOKEN --config instances/keys-example/wrangler.toml
```

Choose a long random value. The admin endpoint fails closed: when `OPS_TOKEN` is unset or empty, every delete request returns `401 unauthorized` and no key is modified. There is no fallback credential.

### Variables (`[vars]`)

- `SERVICE_NAME` — reported by `GET /api/health` and shown in the UI footer. Default `keys.rnpgp.org`.
- `MAX_KEY_BYTES` — maximum binary key size in bytes. Default `1048576` (1 MiB); minimum `1024`; hard maximum 10 MiB.
- `ALLOW_DEV_TOKENS` — **test and local development only**. When `"true"` and no `EMAIL` binding is configured, upload responses include `verification_token`, `verification_url`, and `verifications`. Leave unset in production. When an `EMAIL` binding is present, dev tokens are never returned.

### Optional: Email binding and sender (`EMAIL`, `EMAIL_FROM`)

Verification email is delivered through Cloudflare's Email Service `send_email` binding. In your Wrangler config:

```toml
[[send_email]]
name = "EMAIL"
remote = true

[vars]
EMAIL_FROM = "verify@keys.rnpgp.org"
```

Set up Email Routing / Email Service on your zone and verify the sender domain so `EMAIL_FROM` is an allowed sender address.

Behavior by configuration:

| Configuration | Upload response | Verification |
| --- | --- | --- |
| `EMAIL` + `EMAIL_FROM` | `verification.mail = "sent"`; no token returned | One message per unverified address with a `/verify?token=...` link |
| `EMAIL` only (no `EMAIL_FROM`) | `verification.mail = "unconfigured"`, `mail_available = false`; no token returned | No email sent; addresses stay unverified |
| No `EMAIL`, `ALLOW_DEV_TOKENS=true` | `verification.mail = "unconfigured"`; `verification_token`/`verification_url` included | Local testing links only |
| No `EMAIL`, production | `verification.mail = "unconfigured"`; no token returned | Addresses cannot be confirmed until mail is configured |

If the mail service throws or rejects a message, the upload still succeeds: the key is stored, the response reports `verification.mail = "failed"` (or `"partial"` for mixed results), `sent`/`failed` counts, and no token is leaked. Publishing the key again creates fresh challenges and retries.

Email content includes the key fingerprint, the one-time link, a 24-hour expiry note, and a reminder to ignore the message if the recipient did not publish the key.

## 4. Deploy

```sh
# Validate the bundle without credentials
npm run build

# Deploy with your config
npx wrangler deploy --config instances/keys-example/wrangler.toml
```

### Custom domain and DNS

For `keys.rnpgp.org`:

1. The domain must be active on Cloudflare with DNS managed by Cloudflare.
2. Add a route to the config (or attach a Custom Domain from the Workers dashboard):

   ```toml
   [[routes]]
   pattern = "keys.rnpgp.org/*"
   zone_name = "rnpgp.org"
   ```

3. `wrangler deploy` creates and validates the DNS record and TLS certificate automatically. Traffic is served over HTTPS; the Worker returns `Strict-Transport-Security`.
4. Static assets under `/styles.css`, `/app.js`, `/theme.js`, `/fonts/*`, `/assets/*`, `/favicon*.png` are served from the `public/` assets directory. Dynamic routes (`/`, `/search`, `/keys/*`, `/publish`, `/verify`, `/docs`, `/api/*`, `/robots.txt`, `/sitemap.xml`) run in the Worker.

Set `SERVICE_NAME` to the public hostname shown in the UI and health response.

## 5. Local development

```sh
npx wrangler d1 migrations apply rnp-keyserver --local --config wrangler.example.toml
npx wrangler dev --config wrangler.example.toml
```

Wrangler uses a local D1 database under `.wrangler/`. For local secrets, create `.dev.vars` (gitignored):

```dotenv
OPS_TOKEN=dev-ops-token
ALLOW_DEV_TOKENS=true
```

Then exercise the flow:

```sh
curl -s http://localhost:8787/api/health

# Publish an armored public key and capture the dev verification token
curl -s -X POST http://localhost:8787/api/keys \
  -H "Content-Type: application/pgp-keys" \
  --data-binary @alice-pub.asc

curl -s "http://localhost:8787/verify?token=<TOKEN>"
curl -s "http://localhost:8787/api/keys/search?q=alice@example.org"
```

## 6. Operations

### Health and monitoring

- `GET /api/health` returns `{ "status": "ok", "service": "<SERVICE_NAME>" }`. Use it for uptime checks.
- `GET /api/stats` returns public totals: `{ "keys": n, "verified_uids": n }`.
- Worker logs are available with `npx wrangler tail --config <config>`. Unhandled errors are logged server-side and returned as a generic `500 internal_error` without internal details.

### Deleting or revoking a key

```sh
curl -X DELETE "https://keys.rnpgp.org/api/keys/<FINGERPRINT>" \
  -H "Authorization: Bearer $OPS_TOKEN"
```

This removes the key, all of its User IDs (verified and unverified), and all verification challenges in one batch. Unknown or malformed fingerprints return `404 not_found`; a missing or wrong token returns `401 unauthorized` with `WWW-Authenticate: Bearer`.

### Revocation publication

A revocation service or key owner publishes a revocation by uploading the updated
transferable public key block that contains the key revocation signature (and any
other current signatures). `POST /api/keys` stores the complete binary block
unchanged, and downloads return the same bytes, so clients receive the revocation
signature alongside the key. There is no separate detached-revocation submission
endpoint; no standard keyserver API exists for that flow yet. Unverified User IDs
remain hidden from search while the updated key block is available by fingerprint.

### Backup and restore

Export the D1 database:

```sh
npx wrangler d1 export keys-example --remote --config instances/keys-example/wrangler.toml --output backup.sql
```

`backup.sql` contains the schema and data for all three tables, including key material (stored as BLOBs) and hashed verification challenges. Store it with access controls appropriate for public key data and operational metadata; verification tokens are hashes, not reusable secrets.

To restore into a fresh database, create the database, apply migrations, then execute the SQL dump against it (or import through your SQL tooling). Re-run `wrangler d1 migrations apply --remote` if you restore an older schema.

### Cost and limits

The workload is small: one D1 database, one Worker, static assets, and optional Email sends. D1 free-tier limits are typically sufficient for a community keyserver; configure Cloudflare rate limiting for `POST /api/keys` if you expect automated upload traffic.

## 7. Privacy and abuse posture

### What is stored

- Public key material (binary BLOB), fingerprint, key ID, version, algorithm, key creation time, upload/update timestamps.
- User IDs (display string, parsed name, lowercased email) with verified state and verification timestamps.
- Verification challenges: SHA-256 hash of the token, fingerprint, email, UID, creation/expiry/consumption timestamps.

### What is shown publicly

- Public keys and metadata, including all verified User IDs.
- Only verified User IDs appear in `/api/keys/search`, `/api/keys/:fingerprint`, `/search`, `/keys/:fingerprint`, and `/sitemap.xml`. Unverified User IDs are withheld from every public surface.
- No raw verification tokens are ever stored or returned in production. Upload responses only return dev tokens when `ALLOW_DEV_TOKENS=true` and no `EMAIL` binding exists.

### Public-by-design data

A public keyserver exists so anyone can fetch a public key by fingerprint. Publishing a key makes its key material and fingerprint public immediately, even before verification. Email addresses in User IDs become public only after the mailbox owner confirms the address.

### No tracking

The Worker sets no cookies, runs no analytics, and makes no third-party requests. The frontend loads only same-origin assets; fonts are self-hosted. The Content-Security-Policy restricts scripts, styles, fonts, images, and connections to the origin; there are no inline scripts or styles. Tokens in `/verify?token=...` URLs are sent with a `Referrer-Policy: strict-origin-when-cross-origin` header and verification pages are `noindex` and `Cache-Control: no-store`.

### Abuse controls

- Structural validation rejects secret keys, malformed packets, trailing data, unsupported packet types, and unknown key versions before storage.
- Keys are limited to `MAX_KEY_BYTES` (default 1 MiB). Search terms are limited to 200 characters and results to 50 keys.
- Verification tokens are 32 random bytes, stored only as SHA-256 hashes, single use, and expire after 24 hours.
- Only `POST /api/keys` mutates public data without authentication; `DELETE` requires `OPS_TOKEN` and fails closed.
- HTML output escapes every dynamic value through an auto-escaping template. Search queries are matched with escaped `LIKE` patterns and bound SQL parameters.
- Because uploads send email to addresses in User IDs, consider Cloudflare rate limiting or a WAF rule on `POST /api/keys` if mail abuse becomes a concern, and keep `EMAIL_FROM` on a dedicated subdomain.

### Reporting problems

Follow [SECURITY.md](../SECURITY.md) for vulnerability reports. For abusive keys, delete them with the operator token and contact the site operator.

## 8. Instance scaffolding

```sh
npm run instance:new -- <name> [--dir <directory>]
```

Creates `<directory>/<name>/wrangler.toml` (default `instances/<name>/wrangler.toml`) with the Worker name and D1 database name set to `<name>`. It refuses to overwrite an existing file and prints the remaining commands. Each instance needs its own D1 database and `OPS_TOKEN` secret. Names must be 2-63 lowercase letters, digits, or hyphens.

Validate any instance config with a dry run:

```sh
npx wrangler deploy --dry-run --config instances/<name>/wrangler.toml --outdir dist
```

## 9. API reference

Base URL: your deployed origin. All JSON responses use `Content-Type: application/json; charset=utf-8`. Errors share one shape:

```json
{
  "error": "stable_code",
  "message": "Plain-language cause and fix."
}
```

### `GET /api/health`

Response `200`:

```json
{ "status": "ok", "service": "keys.rnpgp.org" }
```

### `GET /api/stats`

Response `200`:

```json
{ "keys": 12, "verified_uids": 9 }
```

### `GET /api/keys/search?q=<term>`

The search mode is chosen from `q`:

| Query shape | Mode | Matches |
| --- | --- | --- |
| 4-64 hex characters | `fingerprint` | Fingerprint prefix (v4 40 hex or v6 64 hex) or 16-hex key ID prefix (case-insensitive) |
| Contains `@` | `email` | Verified email address, exact and case-insensitive |
| Anything else | `name` | Substring of a verified User ID or parsed name |

- Empty/missing `q`, terms over 200 characters, control characters, malformed emails, and hex strings over 64 characters return `400`.
- Results are limited to 50 keys. Each result includes metadata, verified User IDs only, download URLs, and the key page URL.
- Results for fingerprint/key ID searches include keys even with no verified User IDs; their `uids` array is empty. Email and name search only match verified User IDs.

Example:

```sh
curl -s "https://keys.rnpgp.org/api/keys/search?q=alice@example.org"
```

```json
{
  "query": "alice@example.org",
  "mode": "email",
  "limit": 50,
  "count": 1,
  "results": [
    {
      "fingerprint": "73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C",
      "key_id": "0451409669FFDE3C",
      "version": 4,
      "algorithm": 22,
      "created_at": 1577369391,
      "uids": [
        {
          "uid": "Alice <alice@example.org>",
          "name": "Alice",
          "email": "alice@example.org",
          "verified": true,
          "primary": true,
          "verified_at": 1767225600
        }
      ],
      "downloads": {
        "asc": "/keys/73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C.asc",
        "gpg": "/keys/73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C.gpg"
      },
      "url": "/keys/73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C"
    }
  ]
}
```

### `GET /api/keys/<fingerprint>`

Returns the same key object for a 40- or 64-character hex fingerprint (case-insensitive). Returns `404 not_found` for an unknown or malformed fingerprint.

### `GET /keys/<fingerprint>.asc` and `.gpg`

- `.asc` — ASCII-armored public key with a CRC-24 checksum; `Content-Type: application/pgp-keys`.
- `.gpg` — exact binary key material that was uploaded; `Content-Type: application/octet-stream`.
- Both include `ETag`, `Cache-Control: public, max-age=300`, and `Content-Disposition: attachment; filename="<FINGERPRINT>.<ext>"`.
- Send `If-None-Match` with the ETag (strong, weak `W/`, lists, or `*`) to receive `304` with no body.
- `HEAD` returns the same headers without a body.
- Unknown fingerprints return a styled `404` HTML page.

### `POST /api/keys`

Content types:

- `application/json` — `{"key": "-----BEGIN PGP PUBLIC KEY BLOCK-----..."}`
- `application/pgp-keys`, `text/plain`, `application/octet-stream` — raw armored text or binary packet stream as the body

Validation and behavior:

- Accepts one version 4 or version 6 public key block. Rejects secret-key packets (tags 5/7) anywhere, private key armor blocks, malformed armor or CRC, unsupported packet types, malformed key material, invalid UTF-8/User IDs, trailing bytes, truncated packets, and oversized keys.
- New fingerprint: `201 Created`. Existing fingerprint: `200 OK`, updating key material and adding any new User IDs while preserving existing verified state.
- One challenge is created per distinct lowercase email among User IDs that are not yet verified. Tokens are 32 random bytes (64 hex chars), stored as SHA-256 hashes, valid for 24 hours, single use.
- If `EMAIL` and `EMAIL_FROM` are configured, one verification email is sent per challenge. If `ALLOW_DEV_TOKENS=true` and no `EMAIL` binding exists, the response includes `verification_token`, `verification_url`, and `verifications`.
- Mail failures are caught; the key is still stored and the response reports `verification.mail = "failed"` or `"partial"` without leaking tokens.

Response fields:

```json
{
  "created": true,
  "status": "created",
  "fingerprint": "73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C",
  "key_id": "0451409669FFDE3C",
  "version": 4,
  "algorithm": 22,
  "created_at": 1577369391,
  "uids": [
    { "uid": "Alice <alice@example.org>", "name": "Alice", "email": "alice@example.org", "verified": false, "primary": true }
  ],
  "downloads": { "asc": "/keys/....asc", "gpg": "/keys/....gpg" },
  "url": "/keys/...",
  "verification": {
    "required": true,
    "emails": ["alice@example.org"],
    "challenges": 1,
    "mail": "sent",
    "mail_available": true,
    "sent": 1,
    "failed": 0,
    "dev_tokens": false
  }
}
```

`verification.mail` is one of `"sent"`, `"partial"`, `"failed"`, `"unconfigured"`, or `"not_needed"` (when every address is already verified). `created` is `true` for a new key, `false` for an update.

```sh
curl -X POST "https://keys.rnpgp.org/api/keys" \
  -H "Content-Type: application/pgp-keys" \
  --data-binary @alice-pub.asc
```

### `POST /api/verify`

Body: `{"token": "<64 hex characters>"}` with `Content-Type: application/json`.

- `200` — token consumed; the matching User IDs are marked verified:

```json
{
  "verified": true,
  "email": "alice@example.org",
  "fingerprint": "73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C",
  "key_id": "0451409669FFDE3C",
  "uids": [
    { "uid": "Alice <alice@example.org>", "name": "Alice", "email": "alice@example.org" }
  ],
  "url": "/keys/73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C",
  "downloads": { "asc": "/keys/....asc", "gpg": "/keys/....gpg" }
}
```

- `400 invalid_token` — malformed or missing token.
- `404 invalid_token` — well-formed token not found.
- `400 token_expired` — past the 24-hour lifetime. The token is not consumed.
- `400 token_used` — token was already consumed.
- `415 unsupported_media_type` — body is not JSON.

Tokens are trimmed and case-insensitive hex.

### `GET /verify?token=<token>`

HTML page that consumes the same one-time token and shows the verified address, fingerprint, and links to the key page and download. Errors render styled pages with `400` (expired/used/malformed) or `404` (unknown) status. Verification pages are `noindex` and `Cache-Control: no-store`.

### `DELETE /api/keys/<fingerprint>`

Requires `Authorization: Bearer <OPS_TOKEN>`. Deletes the key, all User IDs, and all verification challenges in one batch.

- `200` — `{ "deleted": true, "fingerprint": "..." }`
- `401 unauthorized` — missing/wrong token, or `OPS_TOKEN` is not configured (fail closed). Includes `WWW-Authenticate: Bearer realm="keyserver"`.
- `404 not_found` — unknown or malformed fingerprint.

```sh
curl -X DELETE "https://keys.rnpgp.org/api/keys/73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C" \
  -H "Authorization: Bearer $OPS_TOKEN"
```

### Error codes

| Code | Status | When |
| --- | --- | --- |
| `missing_query`, `invalid_query` | 400 | Search term is missing, too long, malformed, or contains control characters. |
| `empty` | 400 | Empty key input or body. |
| `not_openpgp` | 400 | Input is neither ASCII armor nor a binary OpenPGP packet stream. |
| `invalid_armor`, `armor_crc_mismatch`, `unsupported_armor_type` | 400 | Malformed armor, bad CRC-24, or non-public-key armor type. |
| `secret_key_rejected` | 400 | Secret-key packet (tags 5/7) or private key block. |
| `invalid_packet`, `truncated_packet`, `trailing_garbage`, `unsupported_packet` | 400 | Malformed packet stream, truncation, extra bytes, or unsupported packet tags. |
| `no_public_key`, `invalid_packet_order` | 400 | No primary public key or wrong packet order. |
| `invalid_key_packet`, `unsupported_key_version`, `invalid_uid` | 400 | Bad key material, unsupported key version (only v4 and v6 are accepted), invalid UTF-8/NUL/empty User ID. |
| `key_too_large` | 413 | Key exceeds `MAX_KEY_BYTES`. |
| `invalid_request` | 400 | Malformed JSON or form body. |
| `unsupported_media_type` | 415 | Unsupported upload/verify content type. |
| `invalid_token` | 400 / 404 | Malformed token (400) or unrecognized token (404). |
| `token_expired`, `token_used` | 400 | Expired or already-consumed token. |
| `unauthorized` | 401 | Missing or invalid `OPS_TOKEN`. |
| `not_found` | 404 | Unknown key fingerprint or API path. |
| `method_not_allowed` | 405 | Unsupported method for an API path; `Allow` header lists valid methods. |
| `internal_error` | 500 | Unexpected server error (details logged, not returned). |

### Limits and response headers

- Maximum key size: `MAX_KEY_BYTES` (default 1 MiB of binary key material; armored text allowance is about 4/3 plus headers).
- Search term: 200 characters; results: 50 keys.
- Verification token lifetime: 24 hours; single use.
- Request bodies for verification: 16 KiB. Form uploads allow the armored size allowance plus 128 KiB for multipart framing.
- Every response includes:

  ```
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  ```

## 10. Troubleshooting

- **`No D1 database binding named DB`** — the `[[d1_databases]]` block is missing from the config or `migrations_dir` does not point at `migrations`.
- **`table keys has no column ...`** — migrations were not applied to the database the Worker uses. Run `wrangler d1 migrations apply <db> --remote --config <config>`.
- **Static pages load but `/` returns 404** — verify `main = "src/index.ts"` and that the config being deployed is the one you expect (`--config`). Assets under `public/` take precedence; do not create an `index.html` there.
- **Upload returns `verification.mail = "unconfigured"`** — set both the `EMAIL` send_email binding and `EMAIL_FROM`.
- **Verification link returns 400/404** — links are single use and expire after 24 hours; publishing the key again creates fresh links.
- **Delete returns 401 even with the right token** — confirm `OPS_TOKEN` is set for the deployed Worker (`wrangler secret put OPS_TOKEN`) and the header is `Authorization: Bearer <token>`. An unset `OPS_TOKEN` never authorizes deletion.
- **`key_too_large`** — the key exceeds `MAX_KEY_BYTES`; export only the public key or raise the variable (up to the 10 MiB hard cap).
- **Local tests cannot import `node:sqlite`** — use Node 22.13 or newer (Node 24 recommended).
