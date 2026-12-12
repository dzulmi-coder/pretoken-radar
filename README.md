# pretoken-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

[![rank](https://make.fun/badge/token-radar-01/dzulmi-coder/pretoken-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

[![reward](https://make.fun/badge/token-radar-01/dzulmi-coder/pretoken-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

An entry for make.fun's **token-radar-01** bounty: rank the protocols in the sealed DefiLlama snapshot that
have no token yet by what their token would be worth if it launched, cost a $1,000 position in each at what
the route actually charges, and hand the reader a verdict instead of a slogan.

This is the seventh build. The first ranked by a peer multiple on a TVL-sorted board (rank/TVL correlation
0.93). The second added launch odds and ranked on a payout. The third ranked the token's implied market cap
and moved the odds to gradient-boosted trees (held-out AUC 0.912 against a 0.759 logistic baseline on the
same folds). The fourth turned the farm plan into money and the fifth tested every value term. This one
puts the six numbers that decide above the fold and makes each farm step carry its own cost and time:

1. **Every row gets a verdict, and the verdict is arithmetic.** `$1,000`, the row's own multiple, less the
   chain's gas both ways and the route's fee, times the odds, over the keeper's hours, against a T-bill
   floor. `FARM` clears the floor and beats the board's median odds, `MARGINAL` clears the floor only,
   `SKIP` does not clear its own gas and fee. 93 rows farm, 66 are marginal, 39 are skips — and the number
   that decided each one is printed on the row, so the call can be argued with.
2. **The costs are real, not a footnote.** Gas comes from a per-chain table applied to every row on that
   chain; the route fee is 0 bps where the position is a deposit or a stake and 40–60 bps where the route
   turns volume over a pool. A plan that charges gas but not the pool fee has costed half the trade, and
   one that calls a 9-cent net a return has costed neither.
3. **The odds model has to pass two tests that are not its own fit.** Shuffling the launch labels and
   refitting lands at AUC 0.493 ± 0.023 — nothing left to find, so the 0.912 is the record and not a leak.
   Pricing each priced peer from the peers listed before it (walk-forward) gives log MAE 1.537 against
   1.757 for a constant, a 1.14× improvement that no fit saw the future to get. Both ship in `lib/tests.ts`
   and print on the page.
4. **All 758 protocols are still accounted for**, and the page recomputes the file. The ledger puts the other
   560 in a bucket with a reason and the buckets close at 758; under it, the page re-derives the row count,
   the implied-cap total, the ordering and an FNV-1a checksum from `window.RADAR.rows` and prints each
   against `board.json`'s own — so the table on screen is provably the file.
5. **Every value term is tested, and only one survives.** Each term is removed, the model refitted and every
   priced peer repriced without it, leave-one-out and walk-forward: the size curve improves both (1.818 vs
   1.690 LOO, 1.879 vs 1.562 walk), and the category centre, seven-day growth and age each cost more error
   than they remove. The table prints all four with both numbers, and the copy no longer claims four terms
   where one carries the model. The printed band catches 60% of real caps in categories of five or more
   peers, against a 277× median width: a band a reader can check against the field, not a promise.
6. **The six numbers that decide are the first thing on the page.** Terms kept, the band's honesty, the
   placebo, the walk-forward, the farm count and the watchlist coverage sit in a row of cards above the
   ledger, each with the figure it is measured against: 1 of 4 terms, 50 of 83 real caps, 0.493 ± 0.023 AUC
   against a coin, 1.54 against 1.76 log MAE over 75 peers, 93 farm of 198, 40 of 40. A reader who
   disagrees with the headline can see which of the six to argue with instead of scrolling for it.
7. **Every farm step carries what it costs and how long it takes**, in that order at the end of the line, on
   all 1,584 steps across the board. `lib/model.ts`'s `validateBoard` refuses a row whose step has no `Cost:`
   or no `Time:`, so the promise cannot drift from the build. The plan is eight steps: confirm the record
   and read the terms, fund a wallet, open through the category's own route, split the entry in two halves
   half a window apart, hold and check weekly, log it, close in two steps, and withdraw entirely if no token
   has come by day 75.
8. **The implied cap shows its own arithmetic.** The detail view prints TVL, the market's multiple for that
   size and category, the seven-day growth factor, the age factor and the odds, as a running product that
   ends on the board's own number, and `validateBoard` recomputes it and refuses a row that does not match.
   The board carries a `no token for` column beside the multiple, so the age the model prices is on the row.
9. **The verdict can be overturned by the reader.** The detail view carries two sliders, the position size
   and the window, and recomputes gross, net, expected, per-hour and the verdict from the same multiple and
   odds the board used, then says which way it moved and why: gas and fee do not scale with the position
   while the payout and the T-bill floor both do. 147 of the 198 rows change verdict at some size or window,
   so the panel is a working control and not a decoration. `lib/econ.ts`'s `economics` takes the position and
   the window as arguments for it, defaulted to the board's own $1,000 and 45 days.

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

## The verdict is arithmetic, so here is the arithmetic

```
gross    = $1,000 × multiple
net      = max(0, gross − gas × 2 − $1,000 × fee_bps × 2 / 10,000)
expected = net × odds
per hour = expected / (45 days × 24h + setup minutes / 60)
hurdle   = $1,000 × 4.30% × 45 / 365        ($5.30)
FARM     = expected > hurdle and odds > the board's median odds
MARGINAL = expected > hurdle, odds below the median
SKIP     = gross ≤ gas + fee, or expected ≤ hurdle
```

`lib/econ.ts` is the whole of it. The point of the floor is that a launch is not a return: on the 39 skip
rows the multiple is so thin against TVL that a $1,000 position pays less than the round trip to withdraw
it. On the top row the same $1,000 nets $478, $243 expected against the $5.30 the T-bills pay, and $0.22 an
hour — a receipt, priced honestly, rather than a job.

## What the board is not

The verdict is a call at one position size and one hold window; $10,000 changes the per-hour column by 10×
and not the ranking. The label is "does this protocol have a token on record today". A protocol that launches later is
mislabelled in this snapshot, and no feature repairs that: the odds are the record's answer rate, measured
where it can be measured. The value band is the model's residual on protocols like the row, not a quote.

## Run it

```
mkdir -p out && node --experimental-strip-types main.ts --input ../input/snapshot.json --output out
```

Node 22, standard library only. It writes `board.json`, `data.js`, the dashboard, the screenshots and
`dossier.json` from the same functions, so the page and the board cannot disagree.
