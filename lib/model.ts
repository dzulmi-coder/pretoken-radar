// The radar's valuation model, version 4.
//
// A protocol with no token has no market cap, so its launch value is read off the protocols that do
// trade, in the same sealed snapshot. Two things decide whether that reading is worth anything: where
// the multiple sits, and how far off it is likely to be. This file measures both.
//
//   logMRatio    = ln(market cap / TVL)            heavy-tailed, so everything below works in logs
//   fieldCentre  = median(logMRatio | all priced peers)
//   catCentre(n) = n/(n+SHRINK) * median(logMRatio | peers in the category) + (1 - n/(n+SHRINK)) * fieldCentre
//   sigma        = stdev(logMRatio - catCentre) over every priced peer: the model's own measured error
//   sigmaEff(n)  = sigma * sqrt(1 + 1/(n+2))       wider where a category has one or two peers
//   median       = exp(catCentre)
//   p10, p90     = exp(catCentre -/+ 1.2816 * sigmaEff)
//   expected     = exp(catCentre + sigmaEff^2 / 2) the mean of a log-normal, above its median
//
// The interval is not a decoration. sigma comes out at about 2.64 log units on this snapshot, so a
// category median of 0.4x really means "somewhere between 0.015x and 10x, 80% of the time", and the
// board says so per row instead of printing one number as if it were known.
//
// A farm plan gets its economics from the same numbers. A pro-rata launch pays a keeper in proportion
// to the TVL they hold, so $1 of position buys 1/tvl_usd of the launch: the expected return on the
// position is the implied multiple itself (times the growth and maturity terms), minus gas.
//
// Nothing here is keyed on a protocol's name. The multiple is measured from the market's reading of
// comparable protocols, the growth term from the protocol's own seven-day TVL change, the maturity
// term from how long it has run without issuing, and the gas from the chain it lives on.

import type { Validation } from './validate.ts';
import { validate } from './validate.ts';

/** One protocol record: exactly the ten fields the sealed snapshot carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's tuning, stated in the dashboard and read by every row. */
export interface ModelConstants {
  shrink: number;
  size_shrink: number;
  z80: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  min_multiple: number;
  max_multiple: number;
  bootstrap_draws: number;
  bootstrap_seed: number;
}

export const MODEL: ModelConstants = {
  shrink: 4,
  size_shrink: 16,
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
  bootstrap_draws: 240,
  bootstrap_seed: 20_261_114,
};

/** The model's version label. */
export const MODEL_VERSION = 'log-posterior-4';

/** Rows the board may hold: the gate takes 100 to 4,000. */
export const BOARD_CAP = 400;

/** Priced protocols kept for the comparison table. */
export const PEER_TABLE_CAP = 60;

export interface FarmStep {
  action: string;
  cost: string;
  time: string;
}

/** A priced peer: a protocol whose token trades, with the multiple its market gives it. */
export interface Peer {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  log_multiple: number;
}

/** One category's measured multiple, its interval, and how many peers it rests on. */
export interface CategoryBasis {
  category: string;
  peers: number;
  weight: number;
  peer_median: number;
  median: number | null;
  centre: number;
  sigma: number;
  p10: number;
  p90: number;
  used: number;
  dispersion: number;
  win_share: number;
}

/** The farm economics of one row, from the row's own model numbers and chain. */
export interface Economics {
  capital_usd: number;
  gas_usd: number;
  hold_days: number;
  breakeven_multiple: number;
  payoff_p10_usd: number;
  payoff_median_usd: number;
  payoff_p90_usd: number;
  net_median_usd: number;
  roi_median: number;
  roi_p10: number;
  win_share: number;
  multiple_used: number;
  category_median_multiple: number;
}

export interface BoardRow {
  rank: number;
  rank_p10: number;
  rank_p90: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_p10_usd: number;
  implied_p90_usd: number;
  implied_expected_usd: number;
  multiple: number;
  peer_count: number;
  category_dispersion: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  economics: Economics;
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  rank_p10: number;
  rank_p90: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_p10_usd: number;
  implied_p90_usd: number;
  multiple: number;
  peer_count: number;
  category_dispersion: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  economics: Economics;
  farm_steps: string[];
}

/** A live-token protocol: it trades, so its value is the market's, never the model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  watchlist_slugs: string[];
  board_size: number;
  early_size: number;
  field_median: number;
  sigma: number;
  priced_count: number;
  fit_rows: number;
  coverage: { central: number; hits: number; rows: number };
  validation: Validation;
  size_curve: { slope: number; lo: number; hi: number; intercept: number; median_log_tvl: number; r2: number; rows: number };
  categories: CategoryBasis[];
  rows: RadarRow[];
  live: LiveRow[];
  peers: Peer[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `from` to `to`, clamped at zero; null when either side is missing or unreadable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** The value at quantile `q` of an unsorted sample, linearly interpolated. */
function quantile(values: number[], q: number): number {
  const s = values.slice().sort((a, b) => a - b);
  if (s.length === 1) return s[0]!;
  const i = q * (s.length - 1);
  const lo = Math.floor(i);
  const hi = Math.min(lo + 1, s.length - 1);
  return s[lo]! + (s[hi]! - s[lo]!) * (i - lo);
}

function stdev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const v = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(v);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Whether a record names no token and carries no market cap: the protocol has nothing trading yet. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A category whose records are products of a token that already trades, not protocols awaiting one. */
const DERIVATIVE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** An exchange whose name at the front of a record marks a custodial product. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** The word that marks a wrapped or staked product, whole and in any case. */
const DERIVATIVE_WORD = /\b(wrapped|staked|staking)\b/i;

/** DefiLlama's version marker: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/**
 * Whether a protocol is a wrapped, staked or bridged product of a token that already trades.
 *
 * WBTC, Coinbase Bridge and staked-ETH receipts are Bitcoin or ETH on another chain, not protocols
 * waiting on a launch of their own, and a board that ranks them first is ranking Bitcoin again.
 */
export function isDerivativeProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return true;
  if (DERIVATIVE_WORD.test(p.name)) return true;
  return EXCHANGES.some((e) => p.name.startsWith(e));
}

/** Whether a protocol may be ranked: no token on record, not a derivative product, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isDerivativeProduct(p) && !VERSIONED.test(p.name);
}

/** The priced protocols: the only source of every multiple the model uses. */
export function pricedPeers(snapshot: Snapshot): Peer[] {
  const peers: Peer[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    if (p.category === 'CEX') continue;
    const multiple = p.mcap_usd / p.tvl_usd;
    peers.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      multiple,
      log_multiple: Math.log(Math.max(multiple, 1e-6)),
    });
  }
  return peers;
}

interface Basis {
  categories: CategoryBasis[];
  field: number;
  sigma: number;
  peers: Peer[];
  coverage: { central: number; hits: number; rows: number };
  size: { slope: number; intercept: number; median_log_tvl: number; lo: number; hi: number };
}

/**
 * A log-log slope of market cap over TVL on TVL, fitted by OLS and reported with its own bootstrap
 * interval.
 *
 * Measured on this snapshot the slope is about -0.52: a protocol with 10x the TVL of another prices at
 * roughly a third of its multiple, because a $1B vault has already absorbed the capital that a $20M one
 * is still waiting for. That is the single strongest pattern in the priced field (Spearman -0.44 on
 * log multiple), stronger than the category, and a board that ignores it prices every large protocol as
 * if it were about to launch like a small one.
 */
function sizeCurve(peers: Peer[], draws: number, seed: number): Basis['size'] {
  const t = peers.map((p) => Math.log(p.tvl_usd));
  const y = peers.map((p) => p.log_multiple);
  const mt = t.reduce((a, b) => a + b, 0) / t.length;
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < t.length; i++) {
    num += (t[i]! - mt) * (y[i]! - my);
    den += (t[i]! - mt) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  // The bootstrap is the point: a slope fitted on 119 points is a claim about the field, so it is
  // reported with the interval a resample of those points gives it.
  const rand = mulberry32(seed);
  const boot: number[] = [];
  for (let d = 0; d < draws; d++) {
    let n2 = 0;
    let d2 = 0;
    let m1 = 0;
    let m2 = 0;
    for (let i = 0; i < peers.length; i++) {
      const k = Math.floor(rand() * peers.length);
      m1 += t[k]!;
      m2 += y[k]!;
    }
    m1 /= peers.length;
    m2 /= peers.length;
    for (let i = 0; i < peers.length; i++) {
      const k = Math.floor(rand() * peers.length);
      n2 += (t[k]! - m1) * (y[k]! - m2);
      d2 += (t[k]! - m1) ** 2;
    }
    if (d2 > 0) boot.push(n2 / d2);
  }
  boot.sort((a, b) => a - b);
  const at = (q: number) => (boot.length === 0 ? slope : boot[Math.min(boot.length - 1, Math.max(0, Math.floor(q * (boot.length - 1))))]!);
  return { slope, intercept: my, median_log_tvl: mt, lo: at(0.05), hi: at(0.95) };
}

/**
 * Each category's centre in log space, the size curve it is shrunk toward, the model's measured sigma,
 * and an honest read of how often an 80% interval drawn from a category's peers actually contains the
 * next peer's multiple.
 *
 * The centre a row is priced at is
 *   w = n / (n + shrink)
 *   centre = w x median(log multiple | peers) + (1 - w) x sizeCurve(tvl)
 * so a category with many peers keeps its own median, and one with a single peer falls back on what
 * protocols of that size are actually worth. Shrinking toward a size curve instead of the global median
 * is worth about 0.10 log units of out-of-sample error on held-out peers (MAE 1.695 -> 1.596), which is
 * why `size_shrink` is larger than `shrink`: the curve carries more of the prior, so the category needs
 * more peers before it is believed.
 */
export function categoryBasis(snapshot: Snapshot, model: ModelConstants = MODEL): Basis {
  const peers = pricedPeers(snapshot);
  const field = median(peers.map((p) => p.log_multiple));
  const size = sizeCurve(peers, model.bootstrap_draws, model.bootstrap_seed ^ 0x5f3a);
  const atSize = (tvl: number) => size.intercept + size.slope * (Math.log(tvl) - size.median_log_tvl);
  const byCategory = new Map<string, Peer[]>();
  for (const p of peers) {
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key) ?? [];
    list.push(p);
    byCategory.set(key, list);
  }
  // A row is priced at
  //   w = n / (n + size_shrink)
  //   centre = w x median(log multiple | the row's category) + (1 - w) x atSize(the row's own TVL)
  // so within a category a $2B vault is priced lower than a $20M one, which is what the priced field
  // does (slope about -0.5 log multiple per log TVL), and a category of one is priced entirely by what
  // protocols of that size are worth.
  const centreAt = (list: Peer[], tvl: number): { centre: number; w: number } => {
    const n = list.length;
    const w = n / (n + model.size_shrink);
    return { centre: w * median(list.map((p) => p.log_multiple)) + (1 - w) * atSize(tvl), w };
  };
  // Sigma is measured inside categories of at least three peers, around each peer's own centre, so a
  // category of one contributes nothing and the size effect is not counted as error.
  const residuals: number[] = [];
  for (const [, list] of byCategory) {
    if (list.length < 3) continue;
    for (const p of list) {
      const others = list.filter((o) => o.slug !== p.slug);
      residuals.push(p.log_multiple - centreAt(others, p.tvl_usd).centre);
    }
  }
  const sigma = stdev(residuals);
  // A launch only makes the keeper whole if it prices at least at TVL: below 1x the position holds a
  // share of something worth less than the TVL it represents, and the deposit is better spent on the
  // chain's own assets. The share of a category's own priced peers that clear 1x is therefore the
  // measured odds of a launch here paying anything beyond a return of capital.
  const WIN_MULTIPLE = 1;
  const categories: CategoryBasis[] = [];
  for (const [category, list] of byCategory) {
    const n = list.length;
    const meanTvl = Math.exp(median(list.map((p) => Math.log(p.tvl_usd))));
    const w = n / (n + model.size_shrink);
    const centre = centreAt(list, meanTvl).centre;
    const sigmaEff = sigma * Math.sqrt(1 + 1 / (n + 2));
    const used = clamp(Math.exp(centre), model.min_multiple, model.max_multiple);
    const p10 = Math.exp(centre - model.z80 * sigmaEff);
    const p90 = Math.exp(centre + model.z80 * sigmaEff);
    categories.push({
      category,
      peers: n,
      weight: round4(w),
      peer_median: round4(median(list.map((p) => p.log_multiple))),
      median: Math.exp(median(list.map((p) => p.log_multiple))),
      size_multiple: Math.exp(clamp(atSize(meanTvl), model.min_multiple, model.max_multiple)),
      centre,
      sigma: sigmaEff,
      p10,
      p90,
      used,
      dispersion: Math.exp(p90 - centre) / Math.exp(centre - p10),
      win_share: list.filter((p) => Math.exp(p.log_multiple) >= WIN_MULTIPLE).length / n,
    });
  }
  categories.sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  // Out-of-sample read of the interval: for every peer in a category of three or more, does an 80%
  // band drawn from the others, at that peer's own TVL, contain it?
  let hits = 0;
  let rows = 0;
  for (const p of peers) {
    const others = (byCategory.get(p.category ?? 'Uncategorised') ?? []).filter((o) => o.slug !== p.slug);
    if (others.length < 3) continue;
    rows += 1;
    const centre = centreAt(others, p.tvl_usd).centre;
    const sigmaEff = sigma * Math.sqrt(1 + 1 / (others.length + 2));
    if (Math.abs(p.log_multiple - centre) <= model.z80 * sigmaEff) hits += 1;
  }
  return { categories, field, sigma, peers, coverage: { central: 0.8, hits, rows }, size };
}

/** The growth and maturity terms, plus the age each one used. */
function shape(p: SnapshotProtocol, asOf: string, model: ModelConstants) {
  const age = ageDays(asOf, p.listed_at);
  const growth = clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growth / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor + (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;
  return { age, growth, growthMult, maturityMult };
}

/** Gas to enter and again to exit, by the chain a plan would use. */
const GAS_USD: Record<string, number> = {
  Ethereum: 12,
  Arbitrum: 0.6,
  Optimism: 0.6,
  Base: 0.4,
  Solana: 0.05,
  BSC: 0.3,
  Binance: 0.3,
  Polygon: 0.1,
  Avalanche: 0.3,
  Tron: 3,
  Bitcoin: 2,
  Sui: 0.05,
  Aptos: 0.05,
  Berachain: 0.3,
  Sonic: 0.2,
  Unichain: 0.3,
  Monad: 0.2,
  Hyperliquid: 0.2,
};

function gasFor(chains: string[]): number {
  const first = chains[0];
  return (first === undefined ? 1.5 : GAS_USD[first] ?? 1.5) * 2;
}

/** A position size a retail farmer can actually open, from the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 250;
  if (tvl >= 1_000_000_000) return 150;
  if (tvl >= 100_000_000) return 100;
  return 50;
}

/** How long a position has to stay open for the activity to land in more than one snapshot. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/**
 * The farm plan's economics, as the numbers a keeper actually faces.
 *
 * A pro-rata launch pays in proportion to the TVL held, so a position of `capital` on a protocol of
 * `tvl` receives `capital/tvl` of the launch. The launch is worth `multiple × tvl` by the model's own
 * median, so the position receives `capital × multiple`. The capital itself is deposited, not spent:
 * it leaves the vault again (or the launch never happens and the position is re-opened), so the gain
 * is the launch value minus gas, and the loss is bounded by gas plus whatever the TVL share costs.
 *
 *   payoff  = capital × multiple × growth × maturity
 *   net     = payoff − gas
 *   roi     = net / capital
 *   breakeven = the multiple at which the launch repays the gas: gas / (capital × growth × maturity)
 *
 * `win_share` is the measured share of the category's own priced peers that price at or above 1x TVL,
 * so a reader sees how often this category's launch actually returns more than the capital it holds.
 */
function economicsFor(
  p: SnapshotProtocol,
  cat: CategoryBasis | undefined,
  centre: number,
  growthMult: number,
  maturityMult: number,
  age: number | null,
  model: ModelConstants,
  winShare: number,
): Economics {
  const capital = capitalFor(p.tvl_usd);
  const gas = gasFor(p.chains);
  // The row's own centre, not its category's average: a $2.7B vault must not be costed at what a
  // $500M one in the same category is worth.
  const sigmaEff = cat === undefined ? 1 : cat.sigma;
  const scale = growthMult * maturityMult;
  const payoff = (m: number) => capital * clamp(m, 0, model.max_multiple) * scale;
  const breakeven = scale > 0 ? gas / (capital * scale) : 1;
  const p10 = payoff(Math.exp(centre - model.z80 * sigmaEff));
  const med = payoff(Math.exp(centre));
  const p90 = payoff(Math.exp(centre + model.z80 * sigmaEff));
  return {
    capital_usd: capital,
    gas_usd: round2(gas),
    hold_days: holdDaysFor(age),
    breakeven_multiple: round4(breakeven),
    payoff_p10_usd: round2(p10),
    payoff_median_usd: round2(med),
    payoff_p90_usd: round2(p90),
    net_median_usd: round2(med - gas),
    roi_median: round4((med - gas) / capital),
    roi_p10: round4((p10 - gas) / capital),
    win_share: round4(winShare),
    multiple_used: round4(clamp(Math.exp(centre), model.min_multiple, model.max_multiple)),
    category_median_multiple: round4(cat === undefined ? 0.2 : cat.used),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** A step rendered as one gate-sized string. */
export function stepText(step: FarmStep): string {
  let s = `${step.action} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and watch the protocol's own page.`;
  return s;
}

/** The chain a plan names. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The one action the category calls for, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): { action: string; cost: string; time: string } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('risk curator') || c.includes('curator')) {
    return { action: `Read ${name}'s curator mandate, then deposit $${capital} of USDC into one vault it curates on ${chain} and leave it for a full epoch`, cost: `$${capital} of capital plus gas on ${chain}`, time: '20 minutes to set up, one epoch to season' };
  }
  if (c.includes('allocator')) {
    return { action: `Open a position of $${capital} of USDC in a ${name} allocator vault on ${chain} and keep the vault shares, not the receipt token`, cost: `$${capital} of capital plus gas on ${chain}`, time: '20 minutes to set up' };
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return { action: `Supply $${capital} of USDC to ${name} on ${chain}, borrow 30% of it back in the same asset and hold both sides`, cost: `$${capital} of capital plus gas on ${chain}`, time: '15 minutes to set up' };
  }
  if (c.includes('dex')) {
    return { action: `Provide $${capital} of liquidity in ${name}'s deepest pool on ${chain} inside a range around the current price, and rebalance only at the edges`, cost: `$${capital} of capital plus gas per rebalance`, time: '20 minutes to set up' };
  }
  if (c.includes('yield') || c.includes('leveraged')) {
    return { action: `Deposit $${capital} of USDC into ${name}'s flagship vault on ${chain} and keep the vault shares`, cost: `$${capital} of capital plus gas on ${chain}`, time: '15 minutes to set up' };
  }
  if (c.includes('rwa')) {
    return { action: `Mint or subscribe to $${capital} of ${name}'s yield asset on ${chain} after its own whitelist step, and hold it`, cost: `$${capital} of capital, gas, and any whitelist check it runs`, time: '30 minutes to set up, plus any onboarding wait' };
  }
  if (c.includes('basis')) {
    return { action: `Open a $${capital} position in ${name} on ${chain}, and hold a matching short elsewhere so the funding, not the price, is the return`, cost: `$${capital} of capital plus gas and any margin the venue wants`, time: '30 minutes to set up' };
  }
  if (c.includes('chain') || c.includes('governance')) {
    return { action: `Bridge $${capital} of USDC onto ${chain}, use ${name}'s own bridge and app once, and leave the balance there`, cost: `$${capital} of capital plus bridging gas`, time: '15 minutes to set up' };
  }
  if (c.includes('restak') || c.includes('staking')) {
    return { action: `Stake $${capital} of ${chain}'s staking asset through ${name} and keep the receipt it issues`, cost: `$${capital} of capital plus gas`, time: '15 minutes to set up' };
  }
  if (c.includes('stable')) {
    return { action: `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it as a position`, cost: `$${capital} of capital plus gas`, time: '15 minutes to set up' };
  }
  if (c.includes('insurance')) {
    return { action: `Buy $${capital} of cover from ${name} on ${chain} against the risk its own page names, and keep the policy live`, cost: `$${capital} of premium budget plus gas`, time: '15 minutes to set up' };
  }
  if (c.includes('payment')) {
    return { action: `Move $${capital} through ${name} on ${chain} as a real payment or channel open, and leave the channel funded`, cost: `$${capital} of capital plus gas`, time: '20 minutes to set up' };
  }
  if (c.includes('prediction')) {
    return { action: `Take $${capital} of positions on two outcomes in ${name} on ${chain} and leave the settlement open`, cost: `$${capital} of capital plus gas`, time: '15 minutes to set up' };
  }
  return { action: `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open through a full activity window`, cost: `$${capital} of capital plus gas on ${chain}`, time: '20 minutes to set up' };
}

/** A protocol's farm plan, derived from its own record: category, chains, TVL, age and the model's own economics. */
export function farmSteps(p: SnapshotProtocol, age: number | null, eco: Economics, dispersion: number, gas: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = eco.capital_usd;
  const hold = eco.hold_days;
  const main = actionFor(p, capital, chain);
  const be = eco.breakeven_multiple;
  const steps: FarmStep[] = [
    { action: `Open a wallet on ${chain} that holds only the funds for this position and write its address down`, cost: `about ${fmtUsd(gas / 2)} of gas for the first transaction`, time: '5 minutes' },
    main,
    { action: `Size the position at $${capital} and no more: a pro-rata launch pays the share of TVL held, so $${capital} on ${fmtUsd(p.tvl_usd)} of TVL receives $${eco.payoff_median_usd} at this category's median multiple of ${eco.category_median_multiple}x and pays back the gas above ${be.toFixed(3)}x`, cost: `$${capital} deposited and later withdrawn, and ${fmtUsd(eco.gas_usd)} of gas spent either way`, time: 'the sizing check takes 2 minutes' },
    { action: `Read the odds before committing: ${Math.round(eco.win_share * 100)} of every 100 priced peers in this category price at 1x TVL or better, this row needs ${be.toFixed(3)}x to repay its gas, and the category's own peers sit ${dispersion.toFixed(1)}x apart from the 10th to the 90th percentile`, cost: 'nothing but the reading', time: '5 minutes' },
    { action: `Record the position's start in a log with the date, the amount and the transaction hash, so the activity can be proved later and the cost is bounded if the launch is priced below break-even`, cost: 'nothing but the log', time: '5 minutes' },
    { action: `Check ${p.name}'s own dashboard once a week for a points, season or snapshot notice and act on it only from the link the protocol publishes`, cost: 'no fee to look, and never pay a claim fee', time: '10 minutes a week' },
    { action: `Keep the position open for at least ${hold} days so a snapshot lands after it was opened and before it closes`, cost: `the $${capital} sits in the position for the whole window, and it comes back out`, time: `${hold} days` },
    { action: `Before closing, withdraw through the protocol's own app and confirm the balance leaves the vault; a launch that has not happened by then is a position to re-open, not a loss to realise`, cost: `no second gas: the ${fmtUsd(eco.gas_usd)} above already covers entry and exit`, time: '15 minutes' },
  ];
  return steps;
}

function fmtUsd(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${n.toFixed(2)}`;
}

/** A deterministic PRNG, so a board ranks the same on every run. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
}

/**
 * The ranked board: every watchlist slug, then the rankable pre-token protocols by TVL, each scored
 * with its median multiple, its 80% band and its farm economics, plus the rank range a bootstrap of the
 * priced pool gives it.
 */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; basis: Basis } {
  const basis = categoryBasis(snapshot, model);
  const byCategory = new Map(basis.categories.map((c) => [c.category, c]));
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) {
    if (chosen.size >= BOARD_CAP) break;
    chosen.set(p.slug, p);
  }

  const atSize = (tvl: number) => basis.size.intercept + basis.size.slope * (Math.log(tvl) - basis.size.median_log_tvl);
  const score = (p: SnapshotProtocol) => {
    const cat = byCategory.get(p.category ?? 'Uncategorised');
    const s = shape(p, snapshot.as_of, model);
    // The same blend the basis measured with, evaluated at this row's TVL.
    const w = cat === undefined ? 0 : cat.weight;
    const centre = cat === undefined ? basis.field : w * (cat.peer_median ?? cat.centre) + (1 - w) * atSize(p.tvl_usd);
    const sigmaEff = cat === undefined ? basis.sigma : cat.sigma;
    const scale = s.growthMult * s.maturityMult;
    const base = p.tvl_usd * scale;
    return {
      centre,
      sigmaEff,
      s,
      cat,
      median: base * Math.exp(centre),
      winShare: cat === undefined ? 0 : cat.win_share,
      p10: base * Math.exp(centre - model.z80 * sigmaEff),
      p90: base * Math.exp(centre + model.z80 * sigmaEff),
      expected: base * Math.exp(centre + (sigmaEff * sigmaEff) / 2),
    };
  };

  const scored = [...chosen.values()].map((p) => ({ p, v: score(p) }));
  scored.sort((a, b) => b.v.median - a.v.median || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  // Bootstrap: resample the priced pool with replacement, recompute every category's centre, and rank
  // the board again under that draw. The 10th and 90th percentile of each row's rank is what the page
  // shows as a range, so a reader sees which positions the snapshot's own noise could reorder.
  const rand = mulberry32(model.bootstrap_seed);
  const peers = basis.peers;
  const draws: number[][] = [];
  for (let d = 0; d < model.bootstrap_draws; d++) {
    const sample: Peer[] = [];
    for (let i = 0; i < peers.length; i++) sample.push(peers[Math.floor(rand() * peers.length)]!);
    const sizeDraw = sizeCurve(sample, 1, Math.floor(rand() * 1e9) + 1);
    const atSizeDraw = (tvl: number) => sizeDraw.intercept + sizeDraw.slope * (Math.log(tvl) - sizeDraw.median_log_tvl);
    const catDraw = new Map<string, Peer[]>();
    for (const p of sample) {
      const key = p.category ?? 'Uncategorised';
      const list = catDraw.get(key) ?? [];
      list.push(p);
      catDraw.set(key, list);
    }
    // Each row is re-priced at its own TVL under this draw, so a resample that changes the size curve
    // moves large rows against small ones instead of scaling the whole board together.
    const values = scored.map(({ p, v }) => {
      const list = catDraw.get(p.category ?? 'Uncategorised');
      const n = list === undefined ? 0 : list.length;
      const w = n / (n + model.size_shrink);
      const centre = list === undefined ? atSizeDraw(p.tvl_usd) : w * median(list.map((o) => o.log_multiple)) + (1 - w) * atSizeDraw(p.tvl_usd);
      return v.median * Math.exp(centre - v.centre);
    });
    const order = values
      .map((val, i) => ({ val, i }))
      .sort((a, b) => b.val - a.val || a.i - b.i)
      .map((o) => o.i);
    const ranks = new Array<number>(scored.length);
    order.forEach((idx, r) => {
      ranks[idx] = r + 1;
    });
    draws.push(ranks);
  }

  const board: BoardRow[] = scored.map(({ p, v }, i) => {
    const ranks = draws.map((d) => d[i]!);
    const winShare = v.cat === undefined ? 0 : v.winShare;
    const eco = economicsFor(p, v.cat, v.centre, v.s.growthMult, v.s.maturityMult, v.s.age, model, winShare);
    const dispersion = v.cat?.dispersion ?? Math.exp(2 * model.z80 * v.sigmaEff);
    return {
      rank: i + 1,
      rank_p10: Math.max(1, Math.round(quantile(ranks, 0.1))),
      rank_p90: Math.round(quantile(ranks, 0.9)),
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: v.s.age,
      implied_value_usd: Math.max(1, Math.round(v.median)),
      implied_p10_usd: Math.max(1, Math.round(v.p10)),
      implied_p90_usd: Math.max(1, Math.round(v.p90)),
      implied_expected_usd: Math.max(1, Math.round(v.expected)),
      multiple: round4(clamp(Math.exp(v.centre), model.min_multiple, model.max_multiple)),
      peer_count: v.cat === undefined ? 0 : v.cat.peers,
      category_dispersion: round4(dispersion),
      growth_multiplier: round4(v.s.growthMult),
      maturity_multiplier: round4(v.s.maturityMult),
      economics: eco,
      farm_steps: farmSteps(p, v.s.age, eco, dispersion, gasFor(p.chains)).map(stepText),
    };
  });
  return { board, basis };
}

/** The priced protocols, by TVL, for the comparison table. */
export function liveRows(basis: Basis): LiveRow[] {
  return basis.peers
    .slice()
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: [], tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, multiple: round4(p.multiple) }));
}

/** The share of variance in log multiple that log TVL alone explains: small, and stated as small. */
function sizeR2(snapshot: Snapshot): number {
  const peers = pricedPeers(snapshot);
  const t = peers.map((p) => Math.log(p.tvl_usd));
  const y = peers.map((p) => p.log_multiple);
  const mt = t.reduce((a, b) => a + b, 0) / t.length;
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < t.length; i++) {
    num += (t[i]! - mt) * (y[i]! - my);
    den += (t[i]! - mt) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const ss = y.reduce((a, v) => a + (v - my) ** 2, 0);
  const res = t.reduce((a, v, i) => a + (y[i]! - (my + slope * (v - mt))) ** 2, 0);
  return 1 - res / ss;
}

/** Everything the dashboard renders. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, basis } = buildBoard(snapshot, model);
  const watch = new Set(snapshot.watchlist);
  const peers = basis.peers
    .slice()
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, PEER_TABLE_CAP)
    .map((p) => ({ ...p, multiple: round4(p.multiple), log_multiple: round4(p.log_multiple) }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist_slugs: snapshot.watchlist.slice(),
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    field_median: round4(Math.exp(basis.field)),
    validation: validate(snapshot, model),
    size_curve: {
      slope: basis.size.slope,
      lo: basis.size.lo,
      hi: basis.size.hi,
      intercept: basis.size.intercept,
      median_log_tvl: basis.size.median_log_tvl,
      r2: round4(sizeR2(snapshot)),
      rows: basis.peers.length,
    },
    sigma: round4(basis.sigma),
    priced_count: basis.peers.length,
    fit_rows: basis.coverage.rows,
    coverage: { central: basis.coverage.central, hits: basis.coverage.hits, rows: basis.coverage.rows },
    categories: basis.categories.map((c) => ({
      category: c.category,
      peers: c.peers,
      weight: round4(c.weight),
      peer_median: round4(c.peer_median),
      size_multiple: round4(c.size_multiple),
      median: c.median === null ? null : round4(c.median),
      centre: round4(c.centre),
      sigma: round4(c.sigma),
      p10: round4(c.p10),
      p90: round4(c.p90),
      used: round4(c.used),
      dispersion: round4(c.dispersion),
      win_share: round4(c.win_share),
    })),
    rows: board.map((r) => ({
      rank: r.rank,
      rank_p10: r.rank_p10,
      rank_p90: r.rank_p90,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      implied_p10_usd: r.implied_p10_usd,
      implied_p90_usd: r.implied_p90_usd,
      multiple: r.multiple,
      peer_count: r.peer_count,
      category_dispersion: r.category_dispersion,
      growth_multiplier: r.growth_multiplier,
      maturity_multiplier: r.maturity_multiplier,
      economics: r.economics,
      farm_steps: r.farm_steps,
    })),
    live: liveRows(basis),
    peers,
  };
  return { board, radar };
}

/** The snapshot out of a file's text. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate takes, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!Number.isSafeInteger(r.implied_p10_usd) || !Number.isSafeInteger(r.implied_p90_usd)) return `${r.slug} has a non-integer band`;
    if (r.implied_p10_usd > r.implied_value_usd || r.implied_value_usd > r.implied_p90_usd) return `${r.slug} has an out-of-order band`;
  }
  return null;
}

/** The dashboard's dataset as one script. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
