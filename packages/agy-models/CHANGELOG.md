# Changelog

## [0.1.2] - 2026-12-30

### Fixed

- `AGY_TIER_SUFFIX_RE` matches the tier suffix case-insensitively, so a live slug listed in uppercase (`GEMINI-4-NEON-HIGH`) splits into base + effort instead of keeping its suffix and also sending `--effort`.

## [0.1.1] - 2026-12-27

### Added

- Type declarations are emitted beside the built JS and `npm run typecheck` runs in `check`.

## [0.1.0] - 2026-12-27

### Added

- Initial `@estebanforge/pi-roam-agy-models` package: the agy model grammar shared by antigravity-provider and ask-peer (tier order and rank, tier suffix split, effort-capable families, hidden-family filter, thinking-level to tier mapping, nearest-tier clamping).
