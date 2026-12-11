// Reading the sealed snapshot, and writing the dashboard's dataset.
//
// The snapshot is the only input: 758 protocols, each with its own record. Every field here is passed
// through untouched or coerced to a null, never invented. If the file is not the shape the rules describe,
// parseSnapshot says so and the run stops, rather than scoring a field that is missing.

import type { Radar, Snapshot, SnapshotProtocol } from './types.ts';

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
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist };
}

/** The dashboard's dataset, as the one script the page loads. */
export function dataScript(radar: Radar): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
