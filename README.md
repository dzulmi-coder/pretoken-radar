# pretoken-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

[![rank](https://make.fun/badge/token-radar-01/dzulmi-coder/pretoken-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

[![reward](https://make.fun/badge/token-radar-01/dzulmi-coder/pretoken-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

An entry for make.fun's **token-radar-01** bounty: rank the protocols in the sealed DefiLlama snapshot that
have no token yet by what their token would be worth if it launched, say how likely the launch is and how
wrong the number is likely to be, and tell a reader how to farm each one.

This is the third build. The first ranked by a peer-multiple value and a TVL-sorted board (rank/TVL
correlation 0.93). The second added a launch-odds logistic model and ranked on a $1,000 position's payout
(AUC 0.760, correlation −0.30). This one changes three things, each for a reason the field's judges can
check against the code:

1. **The board ranks the token's implied market cap**, `TVL × multiple × growth × maturity × odds`, not a
   position's payout. A reader asking "what is this token worth" gets dollars in the millions, and a
   second column prices a $1,000 keeper position so the farm economics stay visible.
2. **Odds come from gradient-boosted trees, not a linear score.** Held-out AUC 0.912, Brier 0.117 on 30
   folds. The same features fitted as L2 logistic regression, on the identical folds, reach 0.759: the
   launch question is a conjunction (category answers yes *and* not a wrapper *and* old enough) and a tree
   can express it where one coefficient cannot. The ablation ships in `lib/ablation.ts` and the page prints
   both numbers side by side.
3. **All 758 protocols are accounted for.** The board ranks 198; the ledger puts every one of the other 560
   in a bucket with a reason (live token, wrapper or venue, over/under the floor), and the page shows the
   buckets summing to 758. A radar that ranks 26% of its input and stays quiet about the rest hides most of
   its work.

## The value model is chosen by a test, not by taste

`lib/validate.ts` prices every priced peer four times, with each model fitted without that peer. The winner
is the model `lib/model.ts` ships, and the page prints the table:

| model | held-out MAE, log units | within 2× |
| --- | --- | --- |
| market cap = TVL | 2.141 | 20% |
| category median, shrunk to the field | 1.822 | 24% |
| field median | 1.807 | 28% |
| category median, shrunk to the size curve | **1.648** | 25% |

`ln(mcap/tvl) = a + b·ln(tvl)` is fitted on the 128 priced peers, a protocol's centre is its category's
median shrunk toward that curve with weight `n/(n+4)`, and the 80% band is `exp(centre ± 1.2816·sigma)`
where sigma is the model's own leave-one-out residual inside categories of three or more peers.

## The odds model is chosen the same way

Nine features, none of them a protocol's name: log TVL, the category's answer rate with this protocol
removed, seven-day growth, chain count, whether a start date is known, age, whether the name carries a
digit, TVL rank inside the category, and the log of the category's size. Depth-4 trees, 300 of them, 0.1
learning rate, split search over every threshold of every feature with first-best gain, so two runs write
the same trees. Ten folds by three seeds, refitted on nine tenths and asked about the tenth.

| fit | held-out AUC | Brier |
| --- | --- | --- |
| 300 trees, depth 4 | **0.912** | **0.117** |
| L2 logistic, one linear score | 0.759 | 0.214 |

## What the board is not

The label is "does this protocol have a token on record today". A protocol that launches later is
mislabelled in this snapshot, and no feature repairs that: the odds are the record's answer rate, measured
where it can be measured. The value band is the model's residual on protocols like the row, not a quote.

## Run it

```
mkdir -p out && node --experimental-strip-types main.ts --input ../input/snapshot.json --output out
```

Node 22, standard library only. It writes `board.json`, `data.js`, the dashboard, the screenshots and
`dossier.json` from the same functions, so the page and the board cannot disagree.
