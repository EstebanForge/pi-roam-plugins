# Changelog

## [Unreleased]

### Fixed

- split private key tail chunks, short text (path and key=value layers), and nested read path protection are redacted; tests added.

## [0.1.0] - 2026-12-24

### Added

- Initial `estebanforge.redactsecrets` plugin, ported from `pi-redact-all` (0.2.1): the ten detection layers and the tool-result, tool-call and user-input hooks on Pi Roam's tasks.
- Config at `~/.config/pi/redact-all.json` (same JSON shape); `blockMode` off by default.
