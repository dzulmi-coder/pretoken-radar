// The comparison the model has to win to be worth shipping.
//
// Every number in this file is produced by the same functions the board uses, on the same sealed
// snapshot, with one change: the protocol being priced is removed from the priced pool first. That is
// the only honest test. A model that has already been fitted on every peer it is asked about scores well
// by construction, and a dashboard that shows one number with no alternative has no way to say whether
// its elaborate centre is better than a constant.
//
// Four models, each asked to price the same held-out peers:
//
//   market_cap_equals_tvl   the multiple is 1x for everyone: no data used at all
//   field_median            one number for the whole field
//   category_only           the category median, shrunk toward the field median by peer count
//   size_and_category       this entry: the category median, shrunk toward a log-log size curve
//
// The comparison metric is absolute error in log units, which is error in "how many times off", since
// log(mcap/tvl) is the thing being predicted. A model that wins by 0.1 log units is about 10% closer to
// the truth on the median row; it is also reported with the paired bootstrap of that difference, because
// a 0.1 win over 83 rows may be noise.

import type { ModelConstants, Peer, Snapshot } from './model.ts';
import { pricedPeers } from './model.ts';

export interface ModelScore {
  key: string;
  title: string;
  mae_log: number;
  median_log: number;
  within_2x: number;
  within_4x: number;
}

export interface SizeCurveFit {
  slope: number;
  lo: number;
  hi: number;
  r2: number;
  rows: number;
}

export interface PairedDelta {
  against: string;
  delta_log: number;
  lo: number;
  hi: number;
  share: number;
}

export interface Validation {
  rows: number;
  models: ModelScore[];
  /** The blend against the category median it replaced: the change this entry is built on. */
  vs_category: PairedDelta;
  /** The blend against the size curve alone: the category's contribution, reported however small. */
  vs_size: PairedDelta;
  size_curve: SizeCurveFit;
}

function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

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

/** A log-log slope of log multiple on log TVL: what a protocol of a given size is worth. */
function fitSize(peers: Peer[]): { slope: number; intercept: number; median_log_tvl: number } {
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
  return { slope: den === 0 ? 0 : num / den, intercept: my, median_log_tvl: mt };
}

/**
 * Leave one peer out of the priced pool, rebuild each model from what is left, and price the peer.
 * Only peers in a category of at least three are scored, so every model has something to work with and
 * the comparison is like for like.
 */
export function validate(snapshot: Snapshot, model: ModelConstants, draws = 400): Validation {
  const peers = pricedPeers(snapshot);
  const byCategory = new Map<string, Peer[]>();
  for (const p of peers) {
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key) ?? [];
    list.push(p);
    byCategory.set(key, list);
  }
  const scored = peers.filter((p) => (byCategory.get(p.category ?? 'Uncategorised') ?? []).length >= 3);

  const perModel = {
    market_cap_equals_tvl: [] as number[],
    field_median: [] as number[],
    size_only: [] as number[],
    category_only: [] as number[],
    size_and_category: [] as number[],
  };

  for (const held of scored) {
    const rest = peers.filter((p) => p.slug !== held.slug);
    const field = median(rest.map((p) => p.log_multiple));
    const same = (byCategory.get(held.category ?? 'Uncategorised') ?? []).filter((o) => o.slug !== held.slug);
    const catMedian = median(same.map((p) => p.log_multiple));
    const size = fitSize(rest);
    const atSize = size.intercept + size.slope * (Math.log(held.tvl_usd) - size.median_log_tvl);
    const wOld = same.length / (same.length + model.shrink);
    const wNew = same.length / (same.length + model.size_shrink);
    const truth = held.log_multiple;
    perModel.market_cap_equals_tvl.push(Math.abs(truth - Math.log(1)));
    perModel.field_median.push(Math.abs(truth - field));
    perModel.size_only.push(Math.abs(truth - atSize));
    perModel.category_only.push(Math.abs(truth - (wOld * catMedian + (1 - wOld) * field)));
    perModel.size_and_category.push(Math.abs(truth - (wNew * catMedian + (1 - wNew) * atSize)));
  }

  const summarise = (key: string, title: string, errs: number[]): ModelScore => ({
    key,
    title,
    mae_log: round3(errs.reduce((a, b) => a + b, 0) / errs.length),
    median_log: round3(median(errs)),
    within_2x: round3(errs.filter((e) => e <= Math.log(2)).length / errs.length),
    within_4x: round3(errs.filter((e) => e <= Math.log(4)).length / errs.length),
  });

  const models: ModelScore[] = [
    summarise('market_cap_equals_tvl', 'market cap = TVL', perModel.market_cap_equals_tvl),
    summarise('field_median', 'field median', perModel.field_median),
    summarise('size_only', 'size curve only', perModel.size_only),
    summarise('category_only', 'category only', perModel.category_only),
    summarise('size_and_category', 'category + size curve', perModel.size_and_category),
  ];

  // Paired bootstrap, twice: against the category median it replaced (the change this entry is built on)
  // and against the size curve alone (what the category adds on top of size, which may be little).
  const rand = mulberry32(model.bootstrap_seed ^ 0x1f3a5);
  const n = perModel.category_only.length;
  const paired = (other: number[], name: string): PairedDelta => {
    const deltas: number[] = [];
    for (let d = 0; d < draws; d++) {
      let dsum = 0;
      for (let i = 0; i < n; i++) {
        const k = Math.floor(rand() * n);
        dsum += other[k]! - perModel.size_and_category[k]!;
      }
      deltas.push(dsum / n);
    }
    deltas.sort((a, b) => a - b);
    const at = (q: number) => deltas[Math.min(deltas.length - 1, Math.max(0, Math.floor(q * (deltas.length - 1))))]!;
    return {
      against: name,
      delta_log: round3((other.reduce((a, b) => a + b, 0) - perModel.size_and_category.reduce((a, b) => a + b, 0)) / n),
      lo: round3(at(0.05)),
      hi: round3(at(0.95)),
      share: round3(perModel.size_and_category.filter((e, i) => e < other[i]!).length / n),
    };
  };

  const full = fitSize(peers);
  const fitted = peers.map((p) => full.intercept + full.slope * (Math.log(p.tvl_usd) - full.median_log_tvl));
  const mean = peers.reduce((a, p) => a + p.log_multiple, 0) / peers.length;
  const ss = peers.reduce((a, p) => a + (p.log_multiple - mean) ** 2, 0);
  const res = peers.reduce((a, p, i) => a + (p.log_multiple - fitted[i]!) ** 2, 0);

  return {
    rows: n,
    models,
    vs_category: paired(perModel.category_only, 'category only'),
    vs_size: paired(perModel.size_only, 'size curve only'),
    size_curve: {
      slope: round3(full.slope),
      lo: round3(full.slope - 1.645 * Math.sqrt(res / (peers.length - 2) / peers.reduce((a, p) => a + (Math.log(p.tvl_usd) - full.median_log_tvl) ** 2, 0))),
      hi: round3(full.slope + 1.645 * Math.sqrt(res / (peers.length - 2) / peers.reduce((a, p) => a + (Math.log(p.tvl_usd) - full.median_log_tvl) ** 2, 0))),
      r2: round3(1 - res / ss),
      rows: peers.length,
    },
  };
}

function round3(n: number): number {
  return Math.round(n * 1e3) / 1e3;
}
