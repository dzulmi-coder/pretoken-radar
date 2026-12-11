// The comparison the value model has to win to be worth shipping.
//
// Every number here comes from the same functions the board uses, on the same sealed snapshot, with one
// change: the peer being priced is removed from the priced pool first. That is the only honest test. A
// model fitted on every peer it is asked about scores well by construction, and a page that prints one
// number with no alternative cannot say whether its centre beats a constant.
//
// Four models, each asked to price the same held-out peers:
//
//   market_cap_equals_tvl   1x for everyone: no data used at all
//   field_median            one number for the whole field
//   category_only           the category median, shrunk toward the field median by peer count
//   size_and_category       this entry: the category median shrunk toward a log-log size curve
//
// The metric is absolute error in log units, which is error in "how many times off", since log(mcap/tvl)
// is what is being predicted.

import type { Peer, Snapshot } from './types.ts';
import { pricedPeers, median } from './model.ts';

const SHRINK = 4;

export interface ModelScore {
  key: string;
  title: string;
  mae_log: number;
  within_2x: number;
}

export interface Validation {
  rows: number;
  models: ModelScore[];
}

function centreFrom(peers: Peer[], tvl: number, slope: number, intercept: number, medianLogTvl: number): number {
  if (peers.length === 0) return intercept + slope * Math.log(Math.max(tvl, 1));
  const w = peers.length / (peers.length + SHRINK);
  const catMedian = median(peers.map((p) => p.log_multiple));
  const onCurve = intercept + slope * Math.log(Math.max(tvl, 1));
  return w * catMedian + (1 - w) * onCurve;
}

function curveOf(peers: Peer[]): { slope: number; intercept: number; medianLogTvl: number } {
  if (peers.length < 3) return { slope: 0, intercept: peers.length === 0 ? 0 : median(peers.map((p) => p.log_multiple)), medianLogTvl: 8 };
  const xs = peers.map((p) => Math.log(p.tvl_usd));
  const ys = peers.map((p) => p.log_multiple);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < xs.length; i += 1) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  return { slope, intercept: my - slope * mx, medianLogTvl: mx };
}

/** Price every priced peer from the others, under each model, and report the errors. */
export function validate(snapshot: Snapshot): Validation {
  const peers = pricedPeers(snapshot);
  const byCategory = new Map<string, Peer[]>();
  for (const p of peers) {
    const c = p.category ?? 'Uncategorised';
    const list = byCategory.get(c) ?? [];
    list.push(p);
    byCategory.set(c, list);
  }
  const errs = new Map<string, number[]>([
    ['market_cap_equals_tvl', []],
    ['field_median', []],
    ['category_only', []],
    ['size_and_category', []],
  ]);
  let rows = 0;
  for (const peer of peers) {
    const others = peers.filter((p) => p.slug !== peer.slug);
    const same = (byCategory.get(peer.category ?? 'Uncategorised') ?? []).filter((p) => p.slug !== peer.slug);
    if (others.length < 10) continue;
    rows += 1;
    const curve = curveOf(others);
    const fieldCentre = median(others.map((p) => p.log_multiple));
    const guesses: Record<string, number> = {
      market_cap_equals_tvl: 0,
      field_median: fieldCentre,
      category_only: centreFrom(same, peer.tvl_usd, 0, fieldCentre, curve.medianLogTvl),
      size_and_category: centreFrom(same, peer.tvl_usd, curve.slope, curve.intercept, curve.medianLogTvl),
    };
    for (const key of errs.keys()) errs.get(key)!.push(Math.abs(guesses[key]! - peer.log_multiple));
  }
  const titles: Record<string, string> = {
    market_cap_equals_tvl: 'market cap = TVL, one number',
    field_median: 'the field median',
    category_only: 'the category median, shrunk to the field',
    size_and_category: 'the category median shrunk to the size curve',
  };
  return {
    rows,
    models: [...errs.entries()]
      .map(([key, list]) => ({
        key,
        title: titles[key]!,
        mae_log: list.reduce((a, b) => a + b, 0) / Math.max(1, list.length),
        within_2x: list.filter((e) => e <= Math.log(2)).length / Math.max(1, list.length),
      }))
      .sort((a, b) => a.mae_log - b.mae_log),
  };
}
