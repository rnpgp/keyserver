# Keyserver policy, abuse handling, and federation

This document describes the operating model for an RNP keyserver instance.
Each deployment is a single trust domain run by its operator; the software
does not provide federation or peering between independent deployments.

## Threat model

- **Untrusted uploads.** Anyone can submit an OpenPGP public key block. The
  server treats all input as untrusted: armor and CRC checks, packet framing,
  key material lengths, User ID limits, and size limits are enforced before
  storage.
- **Unverified identity claims.** A User ID is only a claim until the email
  owner confirms a one-time token. Public search results, key pages, sitemap,
  and HKP/VKSM email lookups expose verified addresses only. Key downloads by
  fingerprint remain public because public keys and fingerprints are
  public-by-design data.
- **Resource exhaustion and mail abuse.** Uploads are size-limited and
  verification challenges are rate-limited by live-challenge deduplication and
  expiry. Operators should add Cloudflare rate limiting or WAF rules on
  `POST /api/keys`, especially when an email binding is configured.
- **Operator trust.** The instance operator can delete keys with `OPS_TOKEN`
  and controls the deployment configuration, database, domain, and mail
  sender. Separate trust domains should run separate instances with separate
  databases and tokens.

## Acceptable use and abuse handling

The service accepts OpenPGP public key blocks for publication and lookup. It
does not accept secret keys, arbitrary files, or non-OpenPGP content. The
following are prohibited:

- uploading keys or User IDs in a way calculated to spam, harass, or deceive
  mailbox owners;
- using automated bulk uploads to exhaust mail, storage, or compute capacity;
- using the service to distribute malware or unlawful content;
- attempting to bypass verification, authentication, rate limits, or access
  controls.

Operators may remove abusive keys, throttle or block abusive clients, and
disable email sending. To report abuse that does not involve a vulnerability,
open an issue in the public repository with the affected fingerprint and a
short description; do not include private keys, passwords, or unrelated
personal data. For vulnerabilities, follow [SECURITY.md](../SECURITY.md) and do
not open a public issue with exploit details.

## Key removal and takedown

A key and all of its User IDs and verification challenges can be removed by the
operator with `DELETE /api/keys/<fingerprint>` and the operator bearer token
(see [docs/deploy.md](deploy.md)). Removal from an instance cannot retract
copies already downloaded or synchronized elsewhere; the service does not
operate or participate in a global append-only log.

For a removal request, include the key fingerprint and the reason in a
repository issue or in the security-reporting channel when the report is
sensitive. The operator records the request, verifies that the key matches the
fingerprint, removes it from the active database, and confirms removal. User
IDs that were never verified are never shown publicly, even before removal.

## Federation and peering

This software is intentionally a single-operator keyserver. It does not expose
an anonymous flooding protocol such as the legacy SKS HKP write protocol and
does not claim to provide a key-transparency log. Operators who need
cross-domain publication should prefer:

1. **Web Key Directory (WKD)** for keys controlled by a domain owner, using the
   companion [rnpgp/wkd](https://github.com/rnpgp/wkd) service; and
2. **Explicit, authenticated synchronization** between named operators, with
   agreed allow-lists, signature checks, replay protection, and abuse
   escalation, rather than open peering.

Any future peering support must keep the same validation limits and privacy
rules as direct uploads, and must document the trust boundary before it is
deployed.

## Operator roles and change control

- **Operator:** owns the Cloudflare account, Worker and D1 database, domain,
  email sender, WAF/rate limits, backups, and `OPS_TOKEN`. The token is scoped
  to key deletion; it is never placed in client code or public artifacts.
- **Maintainer:** reviews code, migrations, and policy changes through pull
  requests and CI checks.
- **Key publisher:** any member of the public who uploads a public key. A
  publisher can only affect keys they upload; email addresses require mailbox
  confirmation before they appear in public metadata.

Runbook, backup, restore, and incident steps are maintained in
[docs/deploy.md](deploy.md). Security reports are handled through
[SECURITY.md](../SECURITY.md).
