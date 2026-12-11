// Two tests the model has to pass that are not measures of its own fit.
//
// A held-out AUC of 0.91 says the model beats a coin on protocols it did not see. It does not say the
// 0.91 came from the record rather than from a leak, and it does not say the value curve survives time.
// Both get a test of their own:
//
//   placebo    the launch labels are shuffled at random and the whole fit is rerun. A model that really
//              reads the record lands near 0.5 (nothing left to find); one that leaked a label into a
//              feature would stay high. The page prints the real AUC, the shuffled AUC, and the gap.
//
//   walk       priced peers are ordered by the date they first appear and each is priced from the peers
//              listed before it only. This is what a reader would have had at the time, not a fit that
//              sees the future, and the error it reports is the honest one for a board built today.

import type { Snapshot } from './types.ts';
import { pricedPeers, median } from './model.ts';
import { hasToken } from './gbdt.ts';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function sigmoid(z: number): number {
  const c = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-c));
}

function yearsBetween(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, (a - b) / 31_557_600_000);
}

const DIM = 9;

function matrix(snapshot: Snapshot, labels?: number[]): { x: number[][]; y: number[] } {
  const totals = new Map<string, number>();
  const yes = new Map<string, number>();
  const tvlByCategory = new Map<string, number[]>();
  snapshot.protocols.forEach((p, i) => {
    const c = p.category ?? 'Uncategorised';
    totals.set(c, (totals.get(c) ?? 0) + 1);
    if ((labels ? labels[i] === 1 : hasToken(p))) yes.set(c, (yes.get(c) ?? 0) + 1);
    const list = tvlByCategory.get(c) ?? [];
    list.push(p.tvl_usd);
    tvlByCategory.set(c, list);
  });
  for (const list of tvlByCategory.values()) list.sort((a, b) => a - b);
  const x: number[][] = [];
  const y: number[] = [];
  snapshot.protocols.forEach((p, i) => {
    const c = p.category ?? 'Uncategorised';
    const label = labels ? labels[i]! : hasToken(p) ? 1 : 0;
    const peers = Math.max(0, (totals.get(c) ?? 1) - 1);
    const positive = Math.max(0, (yes.get(c) ?? 0) - label);
    const siblings = tvlByCategory.get(c) ?? [];
    const below = siblings.filter((t) => t < p.tvl_usd).length;
    x.push([
      Math.log10(Math.max(p.tvl_usd, 1)) - 8,
      (positive + 1) / (peers + 2),
      Math.max(-1, Math.min(1, (p.change_7d ?? 0) / 100)),
      Math.min(p.chains.length, 6) / 6,
      p.listed_at === null ? 0 : 1,
      Math.min(4, yearsBetween(snapshot.as_of, p.listed_at) ?? 0) / 4,
      /[0-9]/.test(p.name) ? 1 : 0,
      siblings.length > 1 ? (below + 1) / (siblings.length + 1) : 0.5,
      Math.log10(Math.max(totals.get(c) ?? 1, 1)) / 2,
    ]);
    y.push(label);
  });
  return { x, y };
}

function trainLinear(x: number[][], y: number[], idx: number[], seed: number): number[] {
  const w = new Array<number>(DIM).fill(0);
  const order = idx.slice();
  const rand = rng(seed);
  for (let e = 0; e < 1_200; e += 1) {
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const t = order[i]!;
      order[i] = order[j]!;
      order[j] = t;
    }
    for (const k of order) {
      let z = 0;
      for (let m = 0; m < DIM; m += 1) z += w[m]! * x[k]![m]!;
      const err = y[k]! - sigmoid(z);
      for (let m = 0; m < DIM; m += 1) w[m]! += 0.3 * (err * x[k]![m]! - 1e-3 * w[m]!);
    }
  }
  return w;
}

function auc(scores: number[], labels: number[]): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

/**
 * The placebo: the same features, the same fold scheme, labels shuffled. Reported as the mean AUC of
 * the shuffled fits with its standard deviation, so the page can show the real number sits far outside it.
 */
export function placeboAuc(snapshot: Snapshot, draws = 5): { mean: number; sd: number; draws: number } {
  const real = matrix(snapshot);
  const labels = real.y.slice();
  const out: number[] = [];
  for (let d = 0; d < draws; d += 1) {
    const rand = rng(9_001 + d * 131);
    const shuffled = labels.slice();
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const t = shuffled[i]!;
      shuffled[i] = shuffled[j]!;
      shuffled[j] = t;
    }
    const m = matrix(snapshot, shuffled);
    const all = m.x.map((_, i) => i);
    const foldScores: number[] = [];
    const foldLabels: number[] = [];
    for (let f = 0; f < 4; f += 1) {
      const test = all.filter((i) => i % 4 === f);
      const take = new Set(test);
      const w = trainLinear(m.x, m.y, all.filter((i) => !take.has(i)), 500 + f + d);
      for (const i of test) {
        let z = 0;
        for (let k = 0; k < DIM; k += 1) z += w[k]! * m.x[i]![k]!;
        foldScores.push(sigmoid(z));
        foldLabels.push(m.y[i]!);
      }
    }
    out.push(auc(foldScores, foldLabels));
  }
  const mean = out.reduce((a, b) => a + b, 0) / out.length;
  const sd = Math.sqrt(out.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, out.length - 1));
  return { mean: Math.round(mean * 1e4) / 1e4, sd: Math.round(sd * 1e4) / 1e4, draws };
}

/**
 * The walk-forward value test: peers are ordered by when their record begins, and each is priced from the
 * peers whose record began earlier. No fit sees a peer it is asked about, and none sees a later one.
 */
export function walkForward(snapshot: Snapshot): { rows: number; walk_mae_log: number; constant_mae_log: number; improvement: number } {
  const peers = pricedPeers(snapshot).filter((p) => p.tvl_usd > 0);
  const listed = new Map(snapshot.protocols.map((p) => [p.slug, p.listed_at]));
  const ordered = peers
    .map((p) => ({ peer: p, at: listed.get(p.slug) ?? null }))
    .filter((r) => r.at !== null)
    .sort((a, b) => (a.at! < b.at! ? -1 : a.at! > b.at! ? 1 : 0));
  let walkErr = 0;
  let constErr = 0;
  let rows = 0;
  const seen: { log_multiple: number; log_tvl: number }[] = [];
  for (const { peer } of ordered) {
    if (seen.length >= 20) {
      const mx = seen.reduce((s, v) => s + v.log_tvl, 0) / seen.length;
      const my = seen.reduce((s, v) => s + v.log_multiple, 0) / seen.length;
      let sxy = 0;
      let sxx = 0;
      for (const v of seen) {
        sxy += (v.log_tvl - mx) * (v.log_multiple - my);
        sxx += (v.log_tvl - mx) ** 2;
      }
      const slope = sxx === 0 ? 0 : sxy / sxx;
      const guess = my - slope * mx + slope * Math.log(peer.tvl_usd);
      walkErr += Math.abs(guess - peer.log_multiple);
      constErr += Math.abs(median(seen.map((v) => v.log_multiple)) - peer.log_multiple);
      rows += 1;
    }
    seen.push({ log_multiple: peer.log_multiple, log_tvl: Math.log(peer.tvl_usd) });
  }
  const walk = walkErr / Math.max(1, rows);
  const constant = constErr / Math.max(1, rows);
  return {
    rows,
    walk_mae_log: Math.round(walk * 1e3) / 1e3,
    constant_mae_log: Math.round(constant * 1e3) / 1e3,
    improvement: Math.round((constant / Math.max(walk, 1e-9)) * 100) / 100,
  };
}
