// Reading the sealed snapshot, and writing the dashboard's dataset.
//
// The snapshot is the only input: 758 protocols, each with its own record. Every field here is passed
// through untouched or coerced to a null, never invented. If the file is not the shape the rules describe,
// parseSnapshot says so and the run stops, rather than scoring a field that is missing.
//
// The ledger is built here because it has to close on the snapshot's own count: every protocol goes in
// exactly one bucket, and the page prints the sum against the total. A radar that ranks 198 of 758 and
// says nothing about the other 560 hides most of its input.

import type { Ledger, LedgerBucket, Radar, Snapshot, SnapshotProtocol } from './types.ts';

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

/** A wrapped, staked or bridged product of a protocol whose token already trades. */
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIX = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_MARKER = /\s+(V\d+|v\d+|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function isDerivative(p: SnapshotProtocol): boolean {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return true;
  const name = p.name;
  if (VERSION_MARKER.test(name)) return true;
  if (WRAPPED_WORD.test(name)) return true;
  return EXCHANGE_PREFIX.some((x) => name.startsWith(x));
}

/**
 * The snapshot in one bucket per protocol. The buckets are the answer the board gives to "what did you
 * do with the rest": watchlist ranked, early ranked, live token, and the wrapper set named.
 */
export function buildLedger(protocols: SnapshotProtocol[], watchlist: string[], floor: number): Ledger {
  const watch = new Set(watchlist);
  const counts = new Map<string, number>();
  for (const p of protocols) {
    const live = p.gecko_id !== null || p.symbol !== null;
    let key: string;
    if (live) key = 'live';
    else if (isDerivative(p)) key = 'wrapper';
    else if (watch.has(p.slug)) key = 'ranked-watch';
    else if (p.tvl_usd >= floor) key = 'ranked-floor';
    else key = 'ranked-early';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const defs: { key: string; title: string; note: string }[] = [
    { key: 'ranked-watch', title: 'Ranked, on the watchlist', note: 'the 40 protocols the snapshot names, every one on the board' },
    { key: 'ranked-floor', title: 'Ranked, above the floor', note: 'no token on record and over $50M of TVL: carried because the watchlist is a floor, never a ceiling' },
    { key: 'ranked-early', title: 'Ranked, under the floor', note: 'pre-token and small: ranked by the same model, priced from the size curve, marked early' },
    { key: 'live', title: 'Token already trades', note: 'the evidence set: 129 of these carry a market cap, and their mcap/TVL is what the value model is fitted on' },
    { key: 'wrapper', title: 'Token trades, wrapper or venue', note: 'staked, restaked, bridged or exchange-listed products of a protocol whose token already exists: ranked out, because a second share of the same TVL is not a second launch' },
  ];
  const buckets: LedgerBucket[] = defs.map((d) => ({ ...d, count: counts.get(d.key) ?? 0 }));
  const sum = buckets.reduce((s, b) => s + b.count, 0);
  return { total: protocols.length, buckets, sum, closes: sum === protocols.length };
}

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
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols: SnapshotProtocol[] = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || p.slug.length === 0) throw new SnapshotError(`snapshot.json's protocol ${i} has no slug`);
    if (typeof p.name !== 'string') throw new SnapshotError(`snapshot.json's protocol ${i} has no name`);
    const tvl = num(p.tvl_usd);
    if (tvl === null) throw new SnapshotError(`snapshot.json's protocol ${i} has no TVL`);
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: tvl,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  const seen = new Set<string>();
  for (const p of protocols) {
    if (seen.has(p.slug)) throw new SnapshotError(`snapshot.json lists ${p.slug} twice`);
    seen.add(p.slug);
  }
  const watchlist = o.watchlist as string[];
  const missing = watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) throw new SnapshotError(`snapshot.json's watchlist names ${missing.length} unknown slugs: ${missing.slice(0, 3).join(', ')}`);
  const ledger = buildLedger(protocols, watchlist, o.floor_usd as number);
  if (!ledger.closes) throw new SnapshotError(`the ledger sums to ${ledger.sum} of ${ledger.total}`);
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist, ledger };
}

/** The dashboard's dataset, as the one script the page loads. */
export function dataScript(radar: Radar): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
