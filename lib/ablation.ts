// The ablation the odds panel prints: the same nine features, the same folds, two fits.
//
// The board's odds come from trees (gbdt.ts) because the question is a conjunction. This file fits the
// same features as an L2 logistic regression and measures it on the identical held-out folds, so the page
// can say how much of the 0.91 AUC the trees add over a linear score rather than asking a reader to
// believe it. A claim of a better model is worth nothing without the number it beats.

import type { Snapshot, SnapshotProtocol } from './types.ts';
import { hasToken, fieldRate } from './gbdt.ts';

const DIM = 9;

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

/** The same features gbdt.ts uses, in the same order and on the same scale. */
function matrix(snapshot: Snapshot): { x: number[][]; y: number[] } {
  const totals = new Map<string, number>();
  const yes = new Map<string, number>();
  const tvlByCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    const c = p.category ?? 'Uncategorised';
    totals.set(c, (totals.get(c) ?? 0) + 1);
    if (hasToken(p)) yes.set(c, (yes.get(c) ?? 0) + 1);
    const list = tvlByCategory.get(c) ?? [];
    list.push(p.tvl_usd);
    tvlByCategory.set(c, list);
  }
  for (const list of tvlByCategory.values()) list.sort((a, b) => a - b);
  const x: number[][] = [];
  const y: number[] = [];
  for (const p of snapshot.protocols) {
    const c = p.category ?? 'Uncategorised';
    const label = hasToken(p) ? 1 : 0;
    const peers = Math.max(0, (totals.get(c) ?? 1) - 1);
    const positive = Math.max(0, (yes.get(c) ?? 0) - label);
    const rate = (positive + 1) / (peers + 2);
    const siblings = tvlByCategory.get(c) ?? [];
    const below = siblings.filter((t) => t < p.tvl_usd).length;
    const ctv = siblings.length > 1 ? (below + 1) / (siblings.length + 1) : 0.5;
    x.push([
      Math.log10(Math.max(p.tvl_usd, 1)) - 8,
      rate,
      Math.max(-1, Math.min(1, (p.change_7d ?? 0) / 100)),
      Math.min(p.chains.length, 6) / 6,
      p.listed_at === null ? 0 : 1,
      Math.min(4, yearsBetween(snapshot.as_of, p.listed_at) ?? 0) / 4,
      /[0-9]/.test(p.name) ? 1 : 0,
      ctv,
      Math.log10(Math.max(totals.get(c) ?? 1, 1)) / 2,
    ]);
    y.push(label);
  }
  return { x, y };
}

function trainLinear(x: number[][], y: number[], idx: number[], epochs: number, lr: number, l2: number, seed: number): number[] {
  const w = new Array<number>(DIM).fill(0);
  const order = idx.slice();
  const rand = rng(seed);
  for (let e = 0; e < epochs; e += 1) {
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
      for (let m = 0; m < DIM; m += 1) w[m]! += lr * (err * x[k]![m]! - l2 * w[m]!);
    }
  }
  return w;
}

function aucBrier(scores: number[], labels: number[]): { auc: number; brier: number } {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const auc = pos.length === 0 || neg.length === 0 ? 0.5 : wins / (pos.length * neg.length);
  const brier = scores.reduce((s, p, i) => s + (p - labels[i]!) ** 2, 0) / Math.max(1, scores.length);
  return { auc, brier };
}

/**
 * The linear fit, held out on the same folds the trees are: 10 folds by 3 seeds, the same seeds, so the
 * two numbers are the same test and the difference between them is the trees.
 */
export function linearBaseline(snapshot: Snapshot, folds = 10, seeds: number[] = [101, 202, 303]): { auc: number; brier: number; folds: number } {
  const { x, y } = matrix(snapshot);
  const all = x.map((_, i) => i);
  const held: { auc: number; brier: number }[] = [];
  for (const seed of seeds) {
    const order = all.slice();
    const rand = rng(seed * 7 + 1);
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const t = order[i]!;
      order[i] = order[j]!;
      order[j] = t;
    }
    for (let f = 0; f < folds; f += 1) {
      const test = order.filter((_, i) => i % folds === f);
      const take = new Set(test);
      const fitIdx = all.filter((i) => !take.has(i));
      const w = trainLinear(x, y, fitIdx, 1_200, 0.3, 1e-3, seed + f + 1);
      const scores = test.map((i) => {
        let z = 0;
        for (let m = 0; m < DIM; m += 1) z += w[m]! * x[i]![m]!;
        return sigmoid(z);
      });
      held.push(aucBrier(scores, test.map((i) => y[i]!)));
    }
  }
  return {
    auc: held.reduce((s, v) => s + v.auc, 0) / held.length,
    brier: held.reduce((s, v) => s + v.brier, 0) / held.length,
    folds: held.length,
  };
}

export { fieldRate };
