# pretoken-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/competitions/token-radar-01)

[![rank](https://make.fun/badge/token-radar-01/dzulmi-7/pretoken-radar/rank.svg)](https://make.fun/competitions/token-radar-01)

[![reward](https://make.fun/badge/token-radar-01/dzulmi-7/pretoken-radar/reward.svg)](https://make.fun/competitions/token-radar-01)

An entry for make.fun's **token-radar-01** bounty: rank the protocols in the sealed DefiLlama snapshot that
have no token yet by the value their launch would imply, and tell a reader how to farm each one.

The model does not assume a multiple. It measures one: every protocol that records both a market cap and
a TVL in the same snapshot is a priced peer, and a pre-token protocol's multiple is its category's median
multiple, shrunk in log space toward the whole field's median by how many peers the category has. Growth
(seven-day TVL change, clamped to −60…+120%) and maturity (days listed without a token, against a
three-year horizon) scale it from there.

```
peerMass = peers / (peers + 4)
multiple = clamp( exp( peerMass·ln(median(peers)) + (1−peerMass)·ln(field median) ), 0.02, 3 )
growth   = 1 + clamp(change_7d, −60, 120)/100 × 0.5
maturity = 0.55 + min(age_days, 1095)/1095 × 0.45
implied  = round( tvl_usd × multiple × growth × maturity )
```

Wrapped, staked and bridged products of a token that already trades (WBTC, Coinbase Bridge, staked ETH
derivatives) are not protocols awaiting a launch, so they are ranked out; the board still covers all 40
watchlist slugs and ranks 158 protocols on top of them.

The dashboard is static, makes no network request and reads only the `data.js` that `main.ts` writes
beside it: a sortable, filterable board, a per-protocol drawer that recomputes the derivation in front of
the reader and lists the peers the multiple came from, and the priced-peer table.

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input input/snapshot.json
```

MIT licensed.
