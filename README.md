# pretoken-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/competitions/token-radar-01)

[![rank](https://make.fun/badge/token-radar-01/dzulmi-coder/pretoken-radar/rank.svg)](https://make.fun/competitions/token-radar-01)

[![reward](https://make.fun/badge/token-radar-01/dzulmi-coder/pretoken-radar/reward.svg)](https://make.fun/competitions/token-radar-01)

An entry for make.fun's **token-radar-01** bounty: rank the protocols in the sealed DefiLlama snapshot that
have no token yet by the value their launch would imply, state how wrong that value is likely to be, and
tell a reader how to farm each one.

## The model is chosen by a test, not by taste

`lib/validate.ts` prices every held-out peer four times, with each model fitted without that peer:

| model | held-out MAE, log units | median | within 2× | within 4× |
| --- | --- | --- | --- | --- |
| market cap = TVL | 1.925 | 1.59 | 24% | 46% |
| field median | 1.592 | 1.48 | 33% | 41% |
| size curve only | 1.513 | 1.19 | 36% | 56% |
| category median only | 1.683 | 1.52 | 23% | 44% |
| **category + size curve** | **1.483** | **1.22** | **34%** | **56%** |

On log(market cap / TVL), an error of 0.69 is a factor of two. The blend beats the category median it
replaced by 0.20 log units (90% bootstrap 0.11 to 0.32) on 65 of every 100 held-out peers. Against the
size curve alone it is 0.03 log units better with a 90% interval of −0.03 to 0.10 on 46 of 100: the honest
reading, printed on the page, is that size does nearly all the work and the category corrects it.

Everything above is recomputed by `lib/validate.ts` on every build and written to `validation` in
`out/data.js`; the dashboard prints it above the board.

## What the model measures

Two things, both from the 119 priced protocols in the same snapshot:

**Size.** Log multiple falls with log TVL, slope −0.53 (90% −0.71 to −0.39, R² 0.17). A $2B vault is
worth a fraction of a $20M one, because a large vault has already absorbed the capital a small one is
still waiting for. This is the strongest single pattern in the priced field (Spearman −0.44), stronger
than the category.

**Category.** Within a category the median multiple is still information, weighted by peer count against
the size curve.

```
logR     = ln(mcap / tvl)
size(t)  = −1.462 − 0.528 × (ln t − 17.517)      fitted by OLS on the priced pool
w        = n / (n + 16)                          n = the category's priced peers
centre   = w × median(logR | category) + (1 − w) × size(tvl)
sigma    = sd(logR − centre)                     within categories of 3+ = 1.97
multiple = clamp( exp(centre), 0.02, 3 )
p10, p90 = exp(centre ∓ 1.2816 × sigma × sqrt(1 + 1/(n+2)))
growth   = 1 + clamp(change_7d, −60, 120)/100 × 0.5
maturity = 0.55 + min(age_days, 1095)/1095 × 0.45
implied  = round( tvl_usd × multiple × growth × maturity )
```

## The interval is tested, not decorative

The model claims an 80% band on every row. To test that claim, each priced peer in a category of three or
more is held out and a band rebuilt from the others: **70 of 82 fall inside** (85% against a nominal 80%),
so the bands are if anything slightly too wide. The dashboard prints that number before it prints the
board.

## Farm economics that say what is at stake

A pro-rata launch pays in proportion to the TVL held, so a position of `capital` on a protocol of `tvl`
receives `capital / tvl` of a launch worth `multiple × tvl`: the payoff is `capital × multiple × growth ×
maturity`. Capital is deposited, not spent, so the loss is bounded by gas:

```
payoff    = capital × multiple × growth × maturity
net       = payoff − gas
breakeven = gas / (capital × growth × maturity)
win_share = the share of the category's priced peers that price at 1× TVL or better
```

A row that needs 0.007× to repay its gas in a category where 0 of 3 peers ever reached 1× is a cheap
ticket, not a good bet, and the drawer says so in that many words.

## The board

Wrapped, staked and bridged products of a token that already trades (WBTC, Coinbase Bridge, staked ETH
derivatives) are not protocols awaiting a launch, so they are ranked out. The board covers all 40
watchlist slugs and ranks 158 protocols on top of them, 198 rows in all.

The dashboard is static, makes no network request and reads only the `data.js` `main.ts` writes beside it:
the five-model comparison with its held-out error, a sortable and filterable board carrying each row's
band, a full-page detail for every protocol that recomputes the derivation in front of the reader, prints
the farm plan with its cost and time, and sets the row against its priced peers, a live-token view that
shows the market cap over TVL the model is fitted on, and a model page that prints the arithmetic and all
33 category medians the blend uses. Four screenshots: the board, a protocol page, the live-token view and
the model.

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input input/snapshot.json
```

MIT licensed.
