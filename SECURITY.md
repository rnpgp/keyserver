# Security policy

This document describes how to report security vulnerabilities in the RNP keyserver (`rnpgp/keyserver`) and what is in scope.

## Reporting a vulnerability

Do not open a public GitHub issue for security vulnerabilities. Report suspected vulnerabilities privately through either of the following channels:

- Use the GitHub private vulnerability reporting button on this repository, available under the Security tab.
- Send an email to the maintainers at security@rnpgp.org.

A report may also be submitted through the Ribose Security Feedback form at <https://www.ribose.com/security/feedback>.

Please include the affected route or module, a description of the impact, and steps to reproduce if possible. Do not include real operator tokens or private keys.

## Scope

In scope:

- OpenPGP parsing and validation in `src/opengp/` (armor, CRC-24, packet headers, key packets, User IDs, size limits).
- Request handling, SQL parameterization, operator authentication, verification token generation/storage/expiry, and response headers.
- HTML escaping, Content-Security-Policy, and client-side script handling.
- Data exposure: unverified User IDs or verification tokens leaking through public API or HTML responses.

Out of scope:

- Public key material and verified User ID information that is intentionally published by the keyserver.
- Email addresses, names, or key claims that were never verified. Verification confirms control of an email address through a one-time link; it does not attest to the real-world identity of a key owner.
- Delivery of verification email through third-party mail infrastructure.
- Vulnerabilities in Cloudflare Workers, D1, or other platform services (report those to Cloudflare).
- Denial of service through resource exhaustion on self-hosted deployments beyond the documented limits; rate limiting and WAF rules are the operator's responsibility.

## Supported versions

Security fixes target the `main` branch. Deployments from forks or older commits should be updated to the latest `main`.

## Advisories

Ribose operates as a CVE Numbering Authority (CNA) and publishes security advisories at <https://cve.ribose.com>. Advisories relating to this project will be published there.

## Handling of data

- The keyserver stores public key material, User IDs (verified and unverified), and SHA-256 hashes of one-time verification tokens. Raw verification tokens are never stored.
- `OPS_TOKEN` is a deployment secret. Never include it in issues, pull requests, or configuration files committed to the repository.
- Operator deletion (`DELETE /api/keys/:fingerprint`) fails closed when `OPS_TOKEN` is unset.

## Hardening checklist for operators

- Set a long random `OPS_TOKEN` through `wrangler secret put`.
- Never set `ALLOW_DEV_TOKENS=true` in production.
- Configure the `EMAIL` binding and `EMAIL_FROM` so addresses can be verified and tokens are never returned in responses.
- Consider Cloudflare rate limiting or WAF rules on `POST /api/keys`.
- Keep Wrangler and dependencies updated and review `npm audit` output before deploying.
