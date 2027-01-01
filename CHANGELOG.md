# Changelog

All notable changes to the RNP keyserver service are recorded in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the service uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Release process, tagging and artifact verification are documented in
[docs/release.md](docs/release.md).

## [Unreleased]

### Added

- Add the tagged release workflow and release policy: version validation,
  source and Worker bundle archives, CycloneDX SBOM, SHA-256 checksums and
  GitHub build-provenance attestations.

## [0.1.0]

### Added

- Initial public keyserver implementation: OpenPGP armor and packet
  validation, v4/v6 fingerprints and key IDs, D1-backed key storage and
  migrations, email verification tokens, search and downloads, operator key
  deletion, health endpoint, server-rendered portal and API reference.
