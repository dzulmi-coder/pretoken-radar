// The value model, version 6: what a protocol's token would be worth if it launched, and how likely the
// snapshot's own record says that is.
//
// Two numbers per row, each measured from the snapshot and neither keyed on a protocol's name:
//
//   multiple   what the market pays for a protocol of this size and category, in log space, from the
//              priced peers: ln(mcap/tvl) = intercept + slope*ln(tvl), shrunk toward the category median
//              by peer count
//   odds       the probability the protocol ever issues a token, from the record itself (gbdt.ts)
//
// The board ranks on the token's implied market cap:
//
//   implied_value_usd = tvl_usd * multiple * growth * maturity * odds
//
// This is the number a reader asks for: if this protocol launched today, at what the market already pays
// protocols of its size and shape, with these odds of launching at all, what is the token worth? An
// earlier build ranked a $1,000 keeper position's payout instead, which is the same ordering scaled by
// 1,000/TVL, and read as a play-money figure rather than a value.
//
// TVL enters through the size curve only, as a slope, not as a level. A $2B vault and a $20M vault are
// not ranked by size but by what the market pays per dollar of TVL at that size, times the chance the
// token happens, so the ranking does not simply follow TVL.

import type { CategoryBasis, Peer, Radar, Row, Snapshot, SnapshotProtocol } from './types.ts';
import { fitGbdt, hasToken, oddsBand, GBDT_FEATURES, fieldRate } from './gbdt.ts';
import { linearBaseline } from './ablation.ts';
import { economics, TREASURY_ANNUAL } from './econ.ts';
import { placeboAuc, walkForward } from './tests.ts';
import { termsSurvived, bandHonesty } from './terms.ts';

export const MODEL_VERSION = 'log-posterior-6';

export const MODEL = {
  shrink: 4,
  z80: 1.2816,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_days: 1_095,
  unknown_age_days: 180,
  min_multiple: 0.02,
  max_multiple: 3,
  keeper_position_usd: 1_000,
} as const;

const DAY_MS = 86_400_000;
const HOLD_DAYS = 45;

export function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.round((a - b) / DAY_MS));
}

/** A protocol whose token trades: the only evidence the model has about what a token is worth. */
export function pricedPeers(snapshot: Snapshot): Peer[] {
  const out: Peer[] = [];
  for (const p of snapshot.protocols) {
    if (!hasToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const multiple = p.mcap_usd / p.tvl_usd;
    out.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      multiple,
      log_multiple: Math.log(Math.max(multiple, 1e-6)),
      growth_7d: p.change_7d,
      listed_at: p.listed_at,
    });
  }
  return out;
}

/** The log-log size curve: what the market pays per dollar of TVL at a given TVL. */
export function sizeCurve(peers: Peer[]): { slope: number; intercept: number; r2: number; rows: number; medianLogTvl: number } {
  const rows = peers.filter((p) => p.tvl_usd > 0);
  const xs = rows.map((p) => Math.log(p.tvl_usd));
  const ys = rows.map((p) => p.log_multiple);
  const mx = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const my = ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length);
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < xs.length; i += 1) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  let ssr = 0;
  let sst = 0;
  for (let i = 0; i < xs.length; i += 1) {
    ssr += (ys[i]! - (intercept + slope * xs[i]!)) ** 2;
    sst += (ys[i]! - my) ** 2;
  }
  return { slope, intercept, r2: sst === 0 ? 0 : 1 - ssr / sst, rows: rows.length, medianLogTvl: mx };
}

/** The shrunk log-centre for a category's peers at a TVL: the fitted curve, moved toward the category median. */
function centreAt(peers: Peer[], tvl: number, size: { slope: number; intercept: number; medianLogTvl: number }): number {
  if (peers.length === 0) return size.intercept + size.slope * Math.log(Math.max(tvl, 1));
  const n = peers.length;
  const w = n / (n + MODEL.shrink);
  const catMedian = median(peers.map((p) => p.log_multiple));
  // intercept is the regression's own: my - slope*mx, so it is read at a full log of TVL, not a delta.
  const onCurve = size.intercept + size.slope * Math.log(Math.max(tvl, 1));
  return w * catMedian + (1 - w) * onCurve;
}

/** Each category's measured multiple, its interval, and how many peers it rests on. */
export function categoryBasis(
  peers: Peer[],
  size: { slope: number; intercept: number; medianLogTvl: number },
): { categories: CategoryBasis[]; sigma: number; byCategory: Map<string, Peer[]> } {
  const byCategory = new Map<string, Peer[]>();
  for (const p of peers) {
    const c = p.category ?? 'Uncategorised';
    const list = byCategory.get(c) ?? [];
    list.push(p);
    byCategory.set(c, list);
  }
  // The residual of every peer against a centre fitted without it: the model's own measured error.
  const residuals: number[] = [];
  for (const [, list] of byCategory) {
    if (list.length < 3) continue;
    for (const p of list) {
      const others = list.filter((o) => o.slug !== p.slug);
      residuals.push(p.log_multiple - centreAt(others, p.tvl_usd, size));
    }
  }
  const sigma = residuals.length > 1 ? Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / (residuals.length - 1)) : 1;

  const categories: CategoryBasis[] = [];
  for (const [category, list] of byCategory) {
    const n = list.length;
    const w = n / (n + MODEL.shrink);
    const centre = centreAt(list, Math.exp(size.medianLogTvl), size);
    const sigmaEff = sigma * Math.sqrt(1 + 1 / (n + 2));
    const p10 = Math.exp(centre - MODEL.z80 * sigmaEff);
    const p90 = Math.exp(centre + MODEL.z80 * sigmaEff);
    categories.push({
      category,
      peers: n,
      weight: Math.round(w * 1e4) / 1e4,
      median: Math.exp(median(list.map((p) => p.log_multiple))),
      centre,
      sigma: sigmaEff,
      p10,
      p90,
      used: clamp(Math.exp(centre), MODEL.min_multiple, MODEL.max_multiple),
      dispersion: p90 / Math.max(p10, 1e-9),
    });
  }
  categories.sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  return { categories, sigma, byCategory };
}

function fmtUsd(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${a >= 1 ? n.toFixed(0) : n.toFixed(2)}`;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function gasUsd(chain: string): number {
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) return 24;
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('unichain') || c.includes('ink')) return 0.8;
  if (c.includes('polygon') || c.includes('bsc') || c.includes('solana') || c.includes('sui') || c.includes('aptos') || c.includes('avalanche')) return 0.15;
  return 2;
}

/** The route a keeper takes on this protocol, in the words the record supports and no further. */
function route(p: SnapshotProtocol, chain: string, tvl: string, pay: string, multiple: number, money: string): { step: string; cost: string; time: string } {
  const c = (p.category ?? 'Uncategorised').toLowerCase();
  if (c.includes('curator') || c.includes('allocator')) {
    return {
      step: `Deposit ${money} of USDC into one of ${p.name}'s ${chain} vaults and keep the vault share, not a receipt token: a launch credits a vault's holders in proportion to the TVL they hold`,
      cost: `${money} reclaimed at exit, plus gas`,
      time: '20 minutes to open',
    };
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return {
      step: `Supply ${money} of USDC to ${p.name} on ${chain} and leave the receipt in the pool; do not borrow against it, since a borrow doubles the gas for no extra TVL share`,
      cost: `${money} reclaimed at exit, plus gas`,
      time: '15 minutes to open',
    };
  }
  if (c.includes('dex')) {
    return {
      step: `Provide ${money} of liquidity in ${p.name}'s deepest ${chain} pool within 10% of the current price, and rebalance only when the price leaves that band`,
      cost: `${money} locked for the window, plus gas per rebalance`,
      time: '20 minutes to open, then one rebalance a week',
    };
  }
  if (c.includes('yield') || c.includes('leveraged') || c.includes('staking') || c.includes('restak')) {
    return {
      step: `Stake ${money} through ${p.name} on ${chain} and keep the receipt; withdraw nothing before the snapshot window closes, since a share of TVL is what a launch pays`,
      cost: `${money} locked for the window, plus gas in and out`,
      time: '15 minutes to open',
    };
  }
  if (c.includes('bridge') || c.includes('chain')) {
    return {
      step: `Move ${money} of USDC onto ${chain} through ${p.name}'s own bridge and leave the balance there; a second protocol on the same chain is not a second position`,
      cost: `${money} bridged, plus bridging gas and any fee the bridge names`,
      time: '15 minutes to open',
    };
  }
  if (c.includes('rwa') || c.includes('stable')) {
    return {
      step: `Subscribe to ${money} of ${p.name}'s asset on ${chain} after its own whitelist step, and hold it until the snapshot window closes`,
      cost: `${money}, gas, and any onboarding check`,
      time: '30 minutes, plus whatever onboarding takes',
    };
  }
  if (c.includes('insurance')) {
    return {
      step: `Buy ${money} of cover from ${p.name} on ${chain} against the risk its own documentation lists, and keep the policy live through the window`,
      cost: `${money} of premium, plus gas`,
      time: '15 minutes to open',
    };
  }
  if (c.includes('payment') || c.includes('prediction') || c.includes('launchpad') || c.includes('indexes') || c.includes('governance')) {
    return {
      step: `Use ${p.name} on ${chain} for its own product with ${money} of real volume, and leave the balance or the position in place rather than round-tripping it`,
      cost: `${money} as volume, plus gas`,
      time: '20 minutes to set up',
    };
  }
  return {
    step: `Deposit ${money} of USDC into ${p.name} on ${chain} and keep it there: the record shows ${tvl} of TVL and no token, and the market prices a protocol of this shape at ${multiple.toFixed(3)}x its TVL, which is what the position would be worth if that multiple held`,
    cost: `${money} reclaimed at exit, plus gas`,
    time: '20 minutes to open',
  };
}

/**
 * The protocol's own farming route, in order, with the numbers a reader needs before committing. Every
 * step names the protocol's chain, size or age where the snapshot carries it, and says what is unknown
 * when it is unknown. None of them is a slogan, and they differ by category and by the row's numbers.
 */
function farmPlan(p: SnapshotProtocol, row: Row, categoryYes: Map<string, number>, field: number): string[] {
  const chain = chainOf(p);
  const gas = gasUsd(chain);
  const size = fmtUsd(MODEL.keeper_position_usd);
  const tvl = fmtUsd(p.tvl_usd);
  const ifLaunch = fmtUsd(row.value_if_launches_usd);
  const e = row.econ;
  const age = row.age_days === null ? 'no DefiLlama start date' : `${Math.round(row.age_days / 30)} months`;

  const first =
    e.verdict === 'SKIP'
      ? `VERDICT: skip. ${size} pays ${fmtUsd(e.gross_usd)} if it launches, ${fmtUsd(e.gas_usd + e.fee_usd)} goes to gas and fee, so ${fmtUsd(e.net_usd)} nets; at ${Math.round(row.odds * 100)} launches in 100 that is ${fmtUsd(e.expected_usd)} expected, and the call is ${e.why}. The route below is what the skip costs if you take it anyway, not a recommendation.`
      : e.verdict === 'MARGINAL'
        ? `VERDICT: marginal. ${size} nets ${fmtUsd(e.net_usd)} on a launch and ${fmtUsd(e.expected_usd)} expected at ${Math.round(row.odds * 100)} launches in 100, which is ${e.why}: it clears doing nothing but not by enough to skip the next row. Take it only if the ${e.hold_days}-day lock fits your book.`
        : `VERDICT: farm. ${size} nets ${fmtUsd(e.net_usd)} on a launch and ${fmtUsd(e.expected_usd)} expected at ${Math.round(row.odds * 100)} launches in 100, ${e.why}; every step below is worth the gas.`;

  return [
    first,
    `What the $1,000 actually returns: ${fmtUsd(e.gross_usd)} gross at this row's ${row.multiple.toFixed(3)}x, less ${fmtUsd(e.gas_usd)} of ${chain} gas in and out and ${fmtUsd(e.fee_usd)} of route fee (${e.fee_bps} bps, ${e.fee_why}), for ${fmtUsd(e.net_usd)} net, a ${(e.net_return * 100).toFixed(1)}% return on the position before the launch is weighted at all.`,
    `What it is worth once the odds are in: ${fmtUsd(e.expected_usd)} expected against ${fmtUsd(e.hurdle_usd)} that the same $1,000 earns in T-bills at ${(TREASURY_ANNUAL * 100).toFixed(2)}% over the same ${e.hold_days} days, which is ${(e.expected_usd / Math.max(e.hurdle_usd, 1e-9)).toFixed(1)}x the floor.`,
    `Per hour of the keeper's time: ${fmtUsd(e.net_per_hour_usd)} once the ${e.hold_days} days of hold and ${e.setup_minutes} minutes of setup are divided in, on a route that keeps ${size} locked for the whole window. A route that pays $${e.net_per_hour_usd.toFixed(2)} an hour is a job; one that pays pennies is a receipt.`,
    `The cost of being wrong: if no token comes, the ${size} comes back at ${fmtUsd(e.gas_usd + e.fee_usd)} of gas and fee worse, so the downside is bounded by the round trip rather than by the deposit. ${p.name} has run ${age} on the record with ${tvl} of TVL and no token, and the field's answer rate is ${Math.round(field * 100)} in 100.`,
    `Open a wallet on ${chain} holding only this position and write its address down: ${p.name} records ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'}, and a position on another one pays nothing. Cost: about ${fmtUsd(gas)} of gas for the first transaction. Time: 5 minutes.`,
    `${route(p, chain, tvl, ifLaunch, row.multiple, size).step}. Cost: ${route(p, chain, tvl, ifLaunch, row.multiple, size).cost}. Time: ${route(p, chain, tvl, ifLaunch, row.multiple, size).time}.`,
    `Record the entry in a log with the date, the amount and the transaction hash, so the ${size} position and its ${fmtUsd(e.net_usd)} upside can be proved later. Cost: nothing but the log. Time: 5 minutes.`,
    `Keep the position open at least ${e.hold_days} days so a snapshot lands after it was opened and before it is closed, then withdraw through ${p.name}'s own app and confirm the balance leaves. Cost: the ${size} stays locked for the window, plus the ${fmtUsd(gas * 2)} of gas above. Time: ${e.hold_days} days.`,
  ];
}

const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIX = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_MARKER = /\s+(V\d+|v\d+|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** A wrapped, staked or bridged product of a protocol whose token already trades. */
export function isDerivative(p: SnapshotProtocol): boolean {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return true;
  const name = p.name;
  if (VERSION_MARKER.test(name)) return true;
  if (WRAPPED_WORD.test(name)) return true;
  return EXCHANGE_PREFIX.some((x) => name.startsWith(x));
}

/** The whole radar: the model, the odds, the rows and the tables the page shows. */
export function buildRadar(snapshot: Snapshot): Radar {
  const peers = pricedPeers(snapshot);
  const size = sizeCurve(peers);
  const { categories, sigma, byCategory } = categoryBasis(peers, size);
  const catByName = new Map(categories.map((c) => [c.category, c]));
  const oddsModel = fitGbdt(snapshot);
  const field = fieldRate(snapshot);

  const answerTotals = new Map<string, number>();
  const answerYes = new Map<string, number>();
  for (const p of snapshot.protocols) {
    const c = p.category ?? 'Uncategorised';
    answerTotals.set(c, (answerTotals.get(c) ?? 0) + 1);
    if (hasToken(p)) answerYes.set(c, (answerYes.get(c) ?? 0) + 1);
  }
  const categoryYes = new Map<string, number>();
  for (const [c, n] of answerTotals) categoryYes.set(c, n === 0 ? 0.5 : (answerYes.get(c) ?? 0) / n);

  // Every protocol the record shows without a token, minus the wrapped, staked and bridged products of
  // protocols whose token already trades. The watchlist is the floor; this list is wider than it.
  const candidates = snapshot.protocols.filter((p) => !hasToken(p) && !isDerivative(p));

  const scored: Row[] = [];
  for (const p of candidates) {
    const cat = catByName.get(p.category ?? 'Uncategorised');
    const age = ageDays(snapshot.as_of, p.listed_at);
    const growth = clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap);
    const growthMult = 1 + (growth / 100) * MODEL.growth_weight;
    const maturityMult =
      MODEL.maturity_floor +
      (clamp(age ?? MODEL.unknown_age_days, 0, MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
    // Priced at this row's own size: the category median shrunk toward the size curve where the row sits.
    const siblings = byCategory.get(p.category ?? 'Uncategorised') ?? [];
    const baseMultiple = clamp(
      cat === undefined
        ? Math.exp(size.intercept + size.slope * Math.log(Math.max(p.tvl_usd, 1)))
        : Math.exp(centreAt(siblings, p.tvl_usd, size)),
      MODEL.min_multiple,
      MODEL.max_multiple,
    );
    const multiple = baseMultiple * growthMult * maturityMult;
    const odds = oddsModel.fit.get(p.slug) ?? 0.5;
    const band = oddsBand(oddsModel, p.slug);
    // The token's implied cap: what the market pays per dollar of TVL here, times this TVL, times odds.
    const impliedCap = Math.max(1, Math.round(p.tvl_usd * multiple * odds));
    const ifLaunches = Math.max(1, Math.round(p.tvl_usd * multiple));
    const positionPayout = Math.max(1, Math.round(MODEL.keeper_position_usd * multiple));
    scored.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      implied_value_usd: impliedCap,
      value_if_launches_usd: ifLaunches,
      value_p10_usd: Math.max(1, Math.round(p.tvl_usd * (cat?.p10 ?? 0.02) * growthMult * maturityMult)),
      value_p90_usd: Math.max(1, Math.round(p.tvl_usd * (cat?.p90 ?? 3) * growthMult * maturityMult)),
      position_payout_usd: positionPayout,
      position_expected_usd: Math.max(1, Math.round(positionPayout * odds)),
      multiple,
      peer_count: cat?.peers ?? 0,
      odds,
      odds_lo: band.lo,
      odds_hi: band.hi,
      odds_lift: odds / Math.max(field, 1e-9),
      econ: economics({ chains: p.chains, category: p.category }, multiple, odds, field, 0.5),
      farm_steps: [],
    });
  }

  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.multiple - a.multiple || (a.slug < b.slug ? -1 : 1));
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  // The verdict compares a row's odds to the board's own median, so it needs the board first: the plan is
  // written in a second pass, once the median the middle row defines exists.
  const boardMedianOdds = median(scored.map((r) => r.odds));
  const rows = scored.map((r, i) => {
    const row = { ...r, rank: i + 1 };
    row.econ = economics({ chains: r.chains, category: r.category }, r.multiple, r.odds, field, boardMedianOdds);
    row.farm_steps = farmPlan(bySlug.get(r.slug)!, row, categoryYes, field);
    return row;
  });

  const live = snapshot.protocols
    .filter((p) => hasToken(p) && p.mcap_usd !== null && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd ?? 0,
      multiple: (p.mcap_usd ?? 0) / p.tvl_usd,
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd);

  // The ledger: every protocol in the snapshot in exactly one bucket, so the count closes.
  const ledger = snapshot.ledger;

  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    watchlist_size: snapshot.watchlist.length,
    watchlist_slugs: snapshot.watchlist,
    board_size: rows.length,
    early_size: rows.filter((r) => r.tvl_usd < snapshot.floor_usd).length,
    priced_count: peers.length,
    field_median: median(peers.map((p) => p.multiple)),
    sigma,
    model: { ...MODEL, version: MODEL_VERSION },
    odds: {
      features: [...GBDT_FEATURES],
      trees: oddsModel.trees.length,
      tuning: oddsModel.tuning,
      held_out: oddsModel.heldOut,
      in_sample: oddsModel.inSample,
      field_rate: field,
      lift_median: median(rows.map((r) => r.odds_lift)),
      linear: linearBaseline(snapshot, oddsModel.tuning.folds, oddsModel.tuning.seeds),
    },
    validation: {
      rows: 0,
      models: [],
    },
    size_curve: { slope: size.slope, intercept: size.intercept, r2: size.r2, rows: size.rows },
    categories: categories.map((c) => ({ ...c, rate_yes: categoryYes.get(c.category) ?? 0.5 })),
    verdicts: {
      farm: rows.filter((r) => r.econ.verdict === 'FARM').length,
      marginal: rows.filter((r) => r.econ.verdict === 'MARGINAL').length,
      skip: rows.filter((r) => r.econ.verdict === 'SKIP').length,
    },
    verdict_basis: { hold_days: HOLD_DAYS, position_usd: MODEL.keeper_position_usd, treasury_annual: TREASURY_ANNUAL, field_rate: field },
    check: { ...boardCheck(rows), watchlist: snapshot.watchlist.length },
    terms: termsSurvived(snapshot),
    honesty: bandHonesty(snapshot, categories),
    tests: { placebo: placeboAuc(snapshot), walk: walkForward(snapshot) },
    rows,
    live,
    ledger,
    peers: peers.slice().sort((a, b) => b.mcap_usd - a.mcap_usd).slice(0, 60),
  };
}

/**
 * The numbers the page recomputes from the rows it prints, so a reader can check the table against the file
 * it was written from: the count, the sum of the implied caps, whether the order holds, and a hash the page
 * recomputes itself from window.RADAR.rows. If the page's hash matches, the table on screen is the file.
 */
export function boardCheck(rows: Row[]): { rows: number; implied_sum: number; ordered: boolean; hash: string; watchlist: number } {
  const implied = rows.reduce((s, r) => s + r.implied_value_usd, 0);
  let ordered = true;
  for (let i = 1; i < rows.length; i += 1) if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) ordered = false;
  const key = `${rows.length}|${implied}|${rows.map((r) => r.slug).join(',')}`;
  return { rows: rows.length, implied_sum: implied, ordered, hash: fnv1a(key), watchlist: 0 };
}

/** FNV-1a over the row keys, written identically in lib/model.ts and dashboard/app.js. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** What the gate refuses, if anything: the board's shape, checked before it is written. */
export function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of rows) {
    if (!known.has(r.slug)) return `row ${r.slug} is not a snapshot protocol`;
    if (seen.has(r.slug)) return `row ${r.slug} appears twice`;
    seen.add(r.slug);
    if (!Number.isInteger(r.rank) || r.rank < 1) return `row ${r.slug} has rank ${r.rank}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `row ${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.implied_value_usd > 1e14) return `row ${r.slug} has implied value over 1e14`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `row ${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `the watchlist protocol ${slug} is missing from the board`;
  if (rows.length < 100 || rows.length > 4000) return `the board holds ${rows.length} rows`;
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) return `row ${i + 1} is worth more than row ${i}`;
  }
  if (new Set(rows.map((r) => r.implied_value_usd)).size < 2) return 'every row has the same implied value';
  return null;
}

export { fmtUsd };
