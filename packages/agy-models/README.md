# agy models

The agy (Antigravity CLI) model grammar shared by `antigravity-provider` and `ask-peer`: the tier vocabulary and order (`low`, `medium`, `high`, `xhigh`), the tier suffix split (`splitAgyTier`), effort-capable families (`isAgyEffortCapable`), the hidden-family filter (`isHiddenAgyModel`), pi thinking-level to tier mapping (`agyTierFromLevel`) and nearest-tier clamping (`nearestAgyTier`).

Consumer-specific grammar (flash/pro families, the alias overlay, catalog grouping) stays with each consumer.

## Development

Edit `index.ts`, then run `npm run sync:packages` at the repo root. Run the tests with `npm run test:packages`.

## License

MIT
