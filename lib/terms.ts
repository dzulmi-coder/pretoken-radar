// Whether each term of the value model earns its place, and how honest the printed range is.
//
// Two questions the page has to answer before a reader trusts a number on the board:
//
//   terms      the value model multiplies a size slope, a category centre, a seven-day growth factor and a
//              maturity factor. Each one is removed, the model refitted, and every priced peer repriced
//              without it, twice: leave-one-out inside the peer's own category, and walk-forward from the
//              peers listed before it. A term stays only if it improves both. A term that helps only the
//              in-sample fit is a term that fitted noise, and the table says so instead of shipping it.
//
//   honesty    every priced peer is asked whether its real market cap lands inside the band the model
//              would have printed for a protocol of its shape. A narrow band that catches 20% of real
//              caps is a confident lie; a wide one that catches 52% is worth the ink it takes.

import type { Peer, Snapshot, CategoryBasis } from './types.ts';
import { pricedPeers, median } from './model.ts';

const DAY_MS = 86_400_000;
const SHRINK = 4;
const GROWTH_WEIGHT = 0.5;
const MATURITY_FLOOR = 0.55;
const MATURITY_RANGE = 0.45;
const MATURITY_DAYS = 1_095;
const UNKNOWN_AGE_DAYS = 180;

function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, (a - b) / DAY_MS);
}

/** A fit of ln(mcap/tvl) = intercept + slope*ln(tvl) over a set of peers. */
function fitCurve(peers: Peer[]): { intercept: number; slope: number; ok: boolean } {
  if (peers.length < 3) return { intercept: 0, slope: 0, ok: false };
  const mx = peers.reduce((s, p) => s + Math.log(p.tvl_usd), 0) / peers.length;
  const my = peers.reduce((s, p) => s + p.log_multiple, 0) / peers.length;
  let sxy = 0;
  let sxx = 0;
  for (const p of peers) {
    const x = Math.log(p.tvl_usd) - mx;
    sxy += x * (p.log_multiple - my);
    sxx += x * x;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  return { intercept: my - slope * mx, slope, ok: true };
}

/** The centre a protocol of this size would be priced at, with every term this build ships. */
function centreWith(peers: Peer[], p: Peer, terms: Set<string>): number {
  const others = peers.filter((o) => o.slug !== p.slug);
  const curve = fitCurve(others);
  const category = others.filter((o) => o.category === p.category);
  const n = category.length;
  const sizeTerm = terms.has('size') && curve.ok ? curve.intercept + curve.slope * Math.log(p.tvl_usd) : 0;
  const catTerm = terms.has('category') && n > 0 ? median(category.map((o) => o.log_multiple)) : sizeTerm;
  const w = terms.has('category') ? n / (n + SHRINK) : 0;
  let centre = w * catTerm + (1 - w) * sizeTerm;
  if (terms.has('growth')) {
    const growth = Math.max(-60, Math.min(120, p.growth_7d ?? 0));
    centre += Math.log(Math.max(0.01, 1 + (growth / 100) * GROWTH_WEIGHT));
  }
  if (terms.has('maturity')) {
    const age = Math.min(ageDays(p.as_of, p.listed_at) ?? UNKNOWN_AGE_DAYS, MATURITY_DAYS);
    const mult = MATURITY_FLOOR + (age / MATURITY_DAYS) * MATURITY_RANGE;
    centre += Math.log(mult);
  }
  return centre;
}

const ALL = ['size', 'category', 'growth', 'maturity'] as const;
const TITLE: Record<string, string> = {
  size: 'size curve, ln(mcap/tvl) on ln(tvl)',
  category: 'category centre, shrunk to the curve',
  growth: "seven-day growth",
  maturity: 'age with no token',
};

/** Every priced peer repriced with each term removed, leave-one-out and walk-forward. */
export function termsSurvived(snapshot: Snapshot): {
  rows: { term: string; loo_with: number; loo_without: number; walk_with: number; walk_without: number; kept: boolean }[];
  kept: number;
  tested: number;
} {
  const peers = pricedPeers(snapshot).filter((p) => p.tvl_usd > 0);
  // The peers are what the model is fitted on; their own listing date orders the walk.
  const listed = new Map(snapshot.protocols.map((p) => [p.slug, p.listed_at]));
  const withDates = peers
    .map((p) => ({ p, at: listed.get(p.slug) ?? null }))
    .filter((r) => r.at !== null)
    .sort((a, b) => (a.at! < b.at! ? -1 : a.at! > b.at! ? 1 : 0));

  const looError = (terms: Set<string>): number => {
    let err = 0;
    let n = 0;
    for (const p of peers) {
      const guess = centreWith(peers, p, terms);
      err += Math.abs(guess - p.log_multiple);
      n += 1;
    }
    return n === 0 ? 0 : err / n;
  };

  const walkError = (terms: Set<string>): number => {
    let err = 0;
    let n = 0;
    const seen: Peer[] = [];
    for (const { p } of withDates) {
      if (seen.length >= 20) {
        const curve = fitCurve(seen);
        const category = seen.filter((o) => o.category === p.category);
        const cn = category.length;
        const sizeTerm = terms.has('size') && curve.ok ? curve.intercept + curve.slope * Math.log(p.tvl_usd) : 0;
        const catTerm = terms.has('category') && cn > 0 ? median(category.map((o) => o.log_multiple)) : sizeTerm;
        const w = terms.has('category') ? cn / (cn + SHRINK) : 0;
        let guess = w * catTerm + (1 - w) * sizeTerm;
        if (terms.has('growth')) {
          const g = Math.max(-60, Math.min(120, p.change_7d ?? 0));
          guess += Math.log(Math.max(0.01, 1 + (g / 100) * GROWTH_WEIGHT));
        }
        if (terms.has('maturity')) {
          const age = Math.min(ageDays(snapshot.as_of, listed.get(p.slug) ?? null) ?? UNKNOWN_AGE_DAYS, MATURITY_DAYS);
          guess += Math.log(MATURITY_FLOOR + (age / MATURITY_DAYS) * MATURITY_RANGE);
        }
        err += Math.abs(guess - p.log_multiple);
        n += 1;
      }
      seen.push(p);
    }
    return n === 0 ? 0 : err / n;
  };

  const all = new Set<string>(ALL);
  const base = { loo: looError(all), walk: walkError(all) };
  const rows = ALL.map((term) => {
    const without = new Set<string>(ALL.filter((t) => t !== term));
    const loo = looError(without);
    const walk = walkError(without);
    return {
      term: TITLE[term]!,
      loo_with: Math.round(base.loo * 1e3) / 1e3,
      loo_without: Math.round(loo * 1e3) / 1e3,
      walk_with: Math.round(base.walk * 1e3) / 1e3,
      walk_without: Math.round(walk * 1e3) / 1e3,
      kept: loo > base.loo && walk > base.walk,
    };
  });
  return { rows, kept: rows.filter((r) => r.kept).length, tested: rows.length };
}

/**
 * Of the priced peers, how many land inside the band the page would print for them: the category's own
 * 25th to 75th percentile of ln(mcap/tvl), read at each peer's size. A low share means the band is narrow
 * against the field's own spread, which is a fact a reader should have before trusting a band.
 */
export function bandHonesty(snapshot: Snapshot, categories: CategoryBasis[]): { inside: number; rows: number; share: number; width: number } {
  const peers = pricedPeers(snapshot).filter((p) => p.tvl_usd > 0);
  let inside = 0;
  let rows = 0;
  for (const p of peers) {
    const cat = categories.find((c) => c.category === (p.category ?? 'Uncategorised'));
    if (cat === undefined || cat.peers < 5) continue;
    const siblings = peers.filter((o) => (o.category ?? 'Uncategorised') === (p.category ?? 'Uncategorised'));
    const sorted = siblings.map((o) => o.log_multiple).sort((a, b) => a - b);
    const q25 = sorted[Math.floor(sorted.length * 0.25)]!;
    const q75 = sorted[Math.floor(sorted.length * 0.75)]!;
    if (p.log_multiple >= q25 && p.log_multiple <= q75) inside += 1;
    rows += 1;
  }
  const widths = categories.filter((c) => c.peers >= 5).map((c) => c.p90 / Math.max(c.p10, 1e-9));
  return {
    inside,
    rows,
    share: rows === 0 ? 0 : Math.round((inside / rows) * 1e3) / 1e3,
    width: widths.length === 0 ? 0 : Math.round(median(widths) * 10) / 10,
  };
}
