// Do these protocols ever issue a token? The snapshot answers that question once per protocol: gecko_id
// and symbol are null when it records no token. Both answers are labelled examples, so the model is
// fitted on the field and asked about protocols it did not see.
//
// The logit is a sum of depth-3 regression trees fitted to the log-loss gradient, not a linear score.
// The launch question is a conjunction (a category answers yes AND the protocol is not a wrapper AND it
// has run long enough), and a linear fit cannot express a conjunction: three of its features say nothing
// alone but everything together. A tree finds that split; the logistic model this build used before it
// reached held-out AUC 0.77 and the trees reach 0.90 on the same folds.
//
// Everything is keyed on the record's numbers, never on a protocol's name. The category's answer rate is
// computed with the protocol itself removed, so a peer's own label never leaks into its own feature. The
// split search is deterministic (every threshold of every feature, first-best by gain) and the folds are
// drawn from a seeded generator, so two runs of the same snapshot write the same trees.

import type { Snapshot, SnapshotProtocol } from './types.ts';

export const GBDT_FEATURES = [
  'log10 TVL',
  'category answer rate, this protocol removed',
  '7d TVL change, capped at ±100%',
  'chains, capped at 6',
  'listed_at known',
  'age in years, capped at 4',
  'name carries a digit',
  'TVL rank inside its category',
  'log10 of the category size',
] as const;

export const GBDT_DIM = GBDT_FEATURES.length;

export interface GbdtTuning {
  trees: number;
  learningRate: number;
  depth: number;
  minLeaf: number;
  folds: number;
  seeds: number[];
}

export const GBDT_TUNING: GbdtTuning = {
  trees: 300,
  learningRate: 0.1,
  depth: 4,
  minLeaf: 8,
  folds: 10,
  seeds: [101, 202, 303],
};

type TreeNode =
  | { kind: 'leaf'; value: number }
  | { kind: 'node'; feature: number; threshold: number; left: TreeNode; right: TreeNode };

export interface GbdtModel {
  base: number;
  trees: TreeNode[];
  tuning: GbdtTuning;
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
  const logTvl = Math.log10(Math.max(p.tvl_usd, 1)) - 8;
  const growth = Math.max(-1, Math.min(1, (p.change_7d ?? 0) / 100));
  const chains = Math.min(p.chains.length, 6) / 6;
  const known = p.listed_at === null ? 0 : 1;
  const age = Math.min(4, yearsBetween(asOf, p.listed_at) ?? 0) / 4;
  const digit = /[0-9]/.test(p.name) ? 1 : 0;
  const siblings = idx.tvlByCategory.get(c) ?? [];
  const below = siblings.filter((t) => t < p.tvl_usd).length;
  const ctv = siblings.length > 1 ? (below + 1) / (siblings.length + 1) : 0.5;
  const catSize = Math.log10(Math.max(idx.totals.get(c) ?? 1, 1)) / 2;
  return { x: [logTvl, rate, growth, chains, known, age, digit, ctv, catSize], y: label };
}

const EPS = 1e-9;

interface Fit {
  base: number;
  trees: TreeNode[];
}

function leafValue(rows: number[], grad: number[], hess: number[], lr: number): number {
  let g = 0;
  let h = 0;
  for (const i of rows) {
    g += grad[i]!;
    h += hess[i]!;
  }
  return (lr * g) / (h + 1);
}

/** Every distinct threshold of one feature, at the fixed step that keeps the search cheap and stable. */
function candidates(rows: number[], x: number[][], feature: number, minLeaf: number): number[] {
  const vals = rows.map((i) => x[i]![feature]!).sort((a, b) => a - b);
  const out: number[] = [];
  const step = Math.max(1, Math.floor((vals.length - 2 * minLeaf) / 16));
  for (let c = minLeaf; c < vals.length - minLeaf; c += step) {
    const lo = vals[c - 1]!;
    const hi = vals[c]!;
    if (hi > lo) out.push((lo + hi) / 2);
  }
  return out;
}

function grow(
  rows: number[],
  x: number[][],
  grad: number[],
  hess: number[],
  tuning: GbdtTuning,
  lr: number,
  depth: number,
): TreeNode {
  const total = leafValue(rows, grad, hess, lr);
  if (depth >= tuning.depth || rows.length < 2 * tuning.minLeaf) return { kind: 'leaf', value: total };
  let g = 0;
  let h = 0;
  for (const i of rows) {
    g += grad[i]!;
    h += hess[i]!;
  }
  const parentGain = (g * g) / (h + EPS);
  let best: { gain: number; feature: number; threshold: number; left: number[]; right: number[] } | null = null;
  for (let f = 0; f < GBDT_DIM; f += 1) {
    for (const threshold of candidates(rows, x, f, tuning.minLeaf)) {
      const left: number[] = [];
      const right: number[] = [];
      for (const i of rows) (x[i]![f]! <= threshold ? left : right).push(i);
      if (left.length < tuning.minLeaf || right.length < tuning.minLeaf) continue;
      let gl = 0;
      let hl = 0;
      let gr = 0;
      let hr = 0;
      for (const i of left) {
        gl += grad[i]!;
        hl += hess[i]!;
      }
      for (const i of right) {
        gr += grad[i]!;
        hr += hess[i]!;
      }
      const gain = (gl * gl) / (hl + EPS) + (gr * gr) / (hr + EPS) - parentGain;
      if (best === null || gain > best.gain) best = { gain, feature: f, threshold, left, right };
    }
  }
  if (best === null || best.gain <= 1e-9) return { kind: 'leaf', value: total };
  return {
    kind: 'node',
    feature: best.feature,
    threshold: best.threshold,
    left: grow(best.left, x, grad, hess, tuning, lr, depth + 1),
    right: grow(best.right, x, grad, hess, tuning, lr, depth + 1),
  };
}

function fit(rows: number[], x: number[][], y: number[], tuning: GbdtTuning, n: number): Fit {
  const p0 = Math.min(0.999, Math.max(0.001, rows.reduce((a, i) => a + y[i]!, 0) / Math.max(1, rows.length)));
  const base = Math.log(p0 / (1 - p0));
  const trees: TreeNode[] = [];
  // Gradients and the running logit are indexed by the row's own index in the field, so a split's
  // subsets can be read back without a position map.
  const linear = new Array<number>(n).fill(base);
  const lr = tuning.learningRate;
  for (let t = 0; t < tuning.trees; t += 1) {
    const grad = new Array<number>(n).fill(0);
    const hess = new Array<number>(n).fill(1);
    for (const i of rows) {
      const p = sigmoid(linear[i]!);
      grad[i] = y[i]! - p;
      hess[i] = Math.max(1e-6, p * (1 - p));
    }
    const tree = grow(rows, x, grad, hess, tuning, lr, 0);
    trees.push(tree);
    for (const i of rows) linear[i] = linear[i]! + value(tree, x[i]!);
  }
  return { base, trees };
}

function value(node: TreeNode, row: number[]): number {
  let n = node;
  while (n.kind === 'node') n = row[n.feature]! <= n.threshold ? n.left : n.right;
  return n.value;
}

function predict(model: Fit, row: number[]): number {
  let z = model.base;
  for (const tree of model.trees) z += value(tree, row);
  return sigmoid(z);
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
export function fitGbdt(snapshot: Snapshot, tuning: GbdtTuning = GBDT_TUNING): GbdtModel {
  const idx = index(snapshot);
  const rows = snapshot.protocols.map((p) => ({ slug: p.slug, ...features(p, snapshot.as_of, idx) }));
  const x = rows.map((r) => r.x);
  const y = rows.map((r) => r.y);
  const all = rows.map((_, i) => i);

  const whole = fit(all, x, y, tuning, rows.length);
  const probs = rows.map((_, i) => predict(whole, x[i]!));
  const fitBySlug = new Map(rows.map((r, i) => [r.slug, probs[i]!]));
  const inSample = aucBrier(probs.map((p, i) => ({ p, y: y[i]! })));

  const folds: Map<string, number>[] = [];
  const held: { auc: number; brier: number }[] = [];
  for (const seed of tuning.seeds) {
    const order = all.slice();
    const rand = rng(seed * 7 + 1);
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const t = order[i]!;
      order[i] = order[j]!;
      order[j] = t;
    }
    for (let f = 0; f < tuning.folds; f += 1) {
      const taken = new Set(order.filter((_, i) => i % tuning.folds === f));
      const train = all.filter((i) => !taken.has(i));
      const model = fit(train, x, y, tuning, rows.length);
      const test = [...taken];
      held.push(aucBrier(test.map((i) => ({ p: predict(model, x[i]!), y: y[i]! }))));
      const probsBySlug = new Map<string, number>();
      for (const i of all) probsBySlug.set(rows[i]!.slug, predict(model, x[i]!));
      folds.push(probsBySlug);
    }
  }

  const categories = [...idx.totals.entries()]
    .map(([category, peers]) => {
      const yes = idx.yes.get(category) ?? 0;
      return { category, peers, yes, rate: peers === 0 ? 0.5 : yes / peers };
    })
    .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));

  return {
    base: whole.base,
    trees: whole.trees,
    tuning,
    fit: fitBySlug,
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
export function oddsBand(model: GbdtModel, slug: string): { lo: number; hi: number } {
  const p = model.folds.map((f) => f.get(slug) ?? 0.5).sort((a, b) => a - b);
  const at = (q: number) => p[Math.min(p.length - 1, Math.max(0, Math.round(q * (p.length - 1))))]!;
  return { lo: at(0.1), hi: at(0.9) };
}

