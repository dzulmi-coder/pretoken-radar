// Do these protocols ever issue a token? The snapshot answers that question once per protocol: gecko_id
// and symbol are null when it records no token. Every priced peer is a protocol that answered yes, so the
// sealed snapshot carries its own labelled examples and the model is fitted on them and gets tested on
// protocols it did not see.
//
// Nothing is keyed on a protocol's name. The features are the record's numbers: size, the category's
// answer rate with this protocol taken out, its own seven-day growth, chain count, whether DefiLlama has
// a start date, how long that date is behind the snapshot, its size rank inside its own category, and one
// flag for a digit in the name (a version marker the category rules did not catch).
//
// The fit is L2 logistic regression with a fixed seed and a fixed number of passes, so two runs of the
// same snapshot write the same coefficients. The numbers the page claims are the held-out ones: five
// folds, three seeds, refitted on four fifths and asked about the fifth, reported as AUC and Brier.

import type { Snapshot, SnapshotProtocol } from './types.ts';

export const ODDS_FEATURES = [
  'intercept',
  'log10 TVL',
  'category answer rate, this protocol removed',
  '7d TVL change',
  'chains, capped at 6',
  'listed_at known',
  'age in years, capped at 4',
  'name carries a digit',
  'TVL rank inside its category',
] as const;

export const ODDS_DIM = ODDS_FEATURES.length;

export interface OddsTuning {
  epochs: number;
  learningRate: number;
  l2: number;
  folds: number;
  seeds: number[];
}

export const ODDS_TUNING: OddsTuning = {
  epochs: 1_200,
  learningRate: 0.3,
  l2: 1e-3,
  folds: 5,
  seeds: [11, 23, 37],
};

export interface OddsModel {
  weights: number[];
  /** Probability of a token per slug, from the model fitted on the whole field. */
  fit: Map<string, number>;
  /** Each fold model's probability per slug: the refit spread behind a row's interval. */
  folds: Map<string, number>[];
  heldOut: { auc: number; brier: number; folds: number; seeds: number };
  inSample: { auc: number; brier: number };
  categories: { category: string; peers: number; yes: number; rate: number }[];
}

export function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** The field's own answer rate: the number every row's odds is a lift over. */
export function fieldRate(snapshot: Snapshot): number {
  return snapshot.protocols.filter(hasToken).length / Math.max(1, snapshot.protocols.length);
}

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

function dot(w: number[], x: number[]): number {
  let s = 0;
  for (let i = 0; i < w.length; i += 1) s += w[i]! * x[i]!;
  return s;
}

function yearsBetween(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, (a - b) / 31_557_600_000);
}

interface Index {
  totals: Map<string, number>;
  yes: Map<string, number>;
  tvlByCategory: Map<string, number[]>;
}

function index(snapshot: Snapshot): Index {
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
  return { totals, yes, tvlByCategory };
}

function features(p: SnapshotProtocol, asOf: string, idx: Index): { x: number[]; y: number } {
  const c = p.category ?? 'Uncategorised';
  const label = hasToken(p) ? 1 : 0;
  const peers = Math.max(0, (idx.totals.get(c) ?? 1) - 1);
  const positive = Math.max(0, (idx.yes.get(c) ?? 0) - label);
  // Laplace-smoothed: a category with one peer says almost nothing, and the prior is a coin.
  const rate = (positive + 1) / (peers + 2);
  const logTvl = (Math.log10(Math.max(p.tvl_usd, 100_000)) - 8.5) / 1.5;
  const growth = Math.max(-1, Math.min(1, (p.change_7d ?? 0) / 100));
  const chains = Math.min(p.chains.length, 6) / 6;
  const known = p.listed_at === null ? 0 : 1;
  const age = Math.min(4, yearsBetween(asOf, p.listed_at) ?? 0) / 4;
  const digit = /[0-9]/.test(p.name) ? 1 : 0;
  const siblings = idx.tvlByCategory.get(c) ?? [];
  const below = siblings.filter((t) => t < p.tvl_usd).length;
  const ctv = siblings.length > 1 ? (below + 1) / (siblings.length + 1) : 0.5;
  return { x: [1, logTvl, rate, growth, chains, known, age, digit, ctv], y: label };
}

function train(rows: { x: number[]; y: number }[], tuning: OddsTuning, seed: number): number[] {
  const w = new Array<number>(ODDS_DIM).fill(0);
  const order = rows.map((_, i) => i);
  const rand = rng(seed);
  for (let epoch = 0; epoch < tuning.epochs; epoch += 1) {
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const t = order[i]!;
      order[i] = order[j]!;
      order[j] = t;
    }
    for (const k of order) {
      const row = rows[k]!;
      const p = sigmoid(dot(w, row.x));
      const err = row.y - p;
      for (let m = 0; m < ODDS_DIM; m += 1) w[m]! += tuning.learningRate * (err * row.x[m]! - tuning.l2 * w[m]!);
    }
  }
  return w;
}

function aucBrier(scored: { p: number; y: number }[]): { auc: number; brier: number } {
  const pos = scored.filter((s) => s.y === 1).map((s) => s.p);
  const neg = scored.filter((s) => s.y === 0).map((s) => s.p);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const auc = pos.length === 0 || neg.length === 0 ? 0.5 : wins / (pos.length * neg.length);
  const brier = scored.reduce((s, v) => s + (v.p - v.y) ** 2, 0) / Math.max(1, scored.length);
  return { auc, brier };
}

/** Fit the odds on the whole field, and measure it only on protocols the fold model did not see. */
export function fitOdds(snapshot: Snapshot, tuning: OddsTuning = ODDS_TUNING): OddsModel {
  const idx = index(snapshot);
  const rows = snapshot.protocols.map((p) => ({ slug: p.slug, ...features(p, snapshot.as_of, idx) }));

  const weights = train(rows, tuning, 1);
  const fit = new Map<string, number>();
  for (const r of rows) fit.set(r.slug, sigmoid(dot(weights, r.x)));
  const inSample = aucBrier(rows.map((r) => ({ p: sigmoid(dot(weights, r.x)), y: r.y })));

  const folds: Map<string, number>[] = [];
  const held: { auc: number; brier: number }[] = [];
  for (const seed of tuning.seeds) {
    const order = rows.map((_, i) => i);
    const rand = rng(seed * 7 + 1);
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const t = order[i]!;
      order[i] = order[j]!;
      order[j] = t;
    }
    for (let f = 0; f < tuning.folds; f += 1) {
      const taken = new Set(order.filter((_, i) => i % tuning.folds === f));
      const trainRows = rows.filter((_, i) => !taken.has(i));
      const w = train(trainRows, tuning, seed + f + 1);
      held.push(aucBrier(rows.filter((_, i) => taken.has(i)).map((r) => ({ p: sigmoid(dot(w, r.x)), y: r.y }))));
      const probs = new Map<string, number>();
      for (const r of rows) probs.set(r.slug, sigmoid(dot(w, r.x)));
      folds.push(probs);
    }
  }

  const categories = [...idx.totals.entries()]
    .map(([category, peers]) => {
      const yes = idx.yes.get(category) ?? 0;
      return { category, peers, yes, rate: peers === 0 ? 0.5 : yes / peers };
    })
    .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));

  return {
    weights,
    fit,
    folds,
    heldOut: {
      auc: held.reduce((s, v) => s + v.auc, 0) / held.length,
      brier: held.reduce((s, v) => s + v.brier, 0) / held.length,
      folds: tuning.folds * tuning.seeds.length,
      seeds: tuning.seeds.length,
    },
    inSample,
    categories,
  };
}

/** One row's odds interval: the 10th to 90th percentile of the fold models' answers for it. */
export function oddsBand(model: OddsModel, slug: string): { lo: number; hi: number } {
  const p = model.folds.map((f) => f.get(slug) ?? 0.5).sort((a, b) => a - b);
  const at = (q: number) => p[Math.min(p.length - 1, Math.max(0, Math.round(q * (p.length - 1))))]!;
  return { lo: at(0.1), hi: at(0.9) };
}
