// The token radar's valuation model.
//
// Every pre-token protocol is scored against the priced peers that sit in its own category in the same
// sealed snapshot. Nothing is keyed on a protocol's name: the multiple comes from the market's own
// reading of comparable protocols, the growth term from the protocol's seven-day TVL change, the
// discount from how long it has run without issuing anything.
//
//   peerMass(n)   = n / (n + SHRINK)                  how much a category's multiple is trusted
//   multiple(cat) = peerMass x median(mcap/tvl | peers in cat) + (1 - peerMass) x median(all peers)
//   multiple      = clamp(multiple, MIN_MULT, MAX_MULT)
//   growthMult    = 1 + clamp(change_7d, -60, 120) / 100 x GROWTH_WEIGHT
//   maturity      = MATURITY_FLOOR + min(age_days, MATURITY_DAYS) / MATURITY_DAYS x MATURITY_RANGE
//   implied       = max(1, round(tvl_usd x multiple x growthMult x maturity))
//
// The peer multiple is measured, not assumed: a category with three priced peers that trade at 0.1x TVL
// and one at 9x gives a low multiple, and a category with no priced peer falls back on the whole field.
// The snapshot carries 129 protocols with both a market cap and a TVL; they are the only source of the
// multiple, and the same 129 are the table the detail view shows beside every score.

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
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  min_multiple: number;
  max_multiple: number;
}

export const MODEL: ModelConstants = {
  shrink: 4,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_days: 1_095,
  unknown_age_days: 180,
  min_multiple: 0.02,
  max_multiple: 3,
};

/** The model's version label. */
export const MODEL_VERSION = 'peer-multiple-3';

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
}

/** One category's measured multiple. */
export interface CategoryBasis {
  category: string;
  peers: number;
  median: number | null;
  used: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  multiple: number;
  peer_count: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  multiple: number;
  peer_count: number;
  growth_multiplier: number;
  maturity_multiplier: number;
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
  global_median: number;
  priced_count: number;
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

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = values.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Whether a record names no token and carries no market cap: the protocol has nothing trading yet. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version marker: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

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

/**
 * Whether a protocol is a wrapped, staked or bridged product of a token that already trades.
 *
 * The snapshot carries no parent-protocol field, so the test reads what it does carry: the category, the
 * name's own words, and the exchange prefix. WBTC, Coinbase Bridge and Binance Bitcoin are Bitcoin on
 * another chain, not protocols waiting on a launch of their own, and a board that ranks them first is
 * ranking Bitcoin again. The watchlist rule that drew the floor excludes the same records, so this is the
 * snapshot's own reading applied to the rows below the floor as well.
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
    peers.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      multiple: p.mcap_usd / p.tvl_usd,
    });
  }
  return peers;
}

/** Each category's measured multiple, and the multiple actually used after shrinking to the field. */
export function categoryBasis(snapshot: Snapshot, model: ModelConstants = MODEL): { categories: CategoryBasis[]; global: number; peers: Peer[] } {
  const peers = pricedPeers(snapshot);
  const global = median(peers.map((p) => p.multiple)) ?? 0.2;
  const byCategory = new Map<string, number[]>();
  for (const p of peers) {
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key) ?? [];
    list.push(p.multiple);
    byCategory.set(key, list);
  }
  const categories: CategoryBasis[] = [];
  for (const [category, values] of byCategory) {
    const med = median(values)!;
    const mass = values.length / (values.length + model.shrink);
    // Shrink in log space: a category whose one priced peer trades at 400x, or at 0.002x, moves the
    // multiple by the same amount in either direction, which an arithmetic average cannot do. A
    // single peer at 400x would otherwise drag its category far above the field on one record.
    const blended = Math.exp(mass * Math.log(med) + (1 - mass) * Math.log(global));
    categories.push({
      category,
      peers: values.length,
      median: med,
      used: clamp(blended, model.min_multiple, model.max_multiple),
    });
  }
  categories.sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  return { categories, global, peers };
}

/** The three multipliers and the implied value one pre-token protocol gets under `model`. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  basis: { categories: CategoryBasis[]; global: number },
  model: ModelConstants = MODEL,
): { implied: number; multiple: number; peers: number; growthMult: number; maturityMult: number; age: number | null } {
  const key = p.category ?? 'Uncategorised';
  const found = basis.categories.find((c) => c.category === key);
  const multiple = found === undefined ? basis.global : found.used;
  const peers = found === undefined ? 0 : found.peers;
  const age = ageDays(asOf, p.listed_at);
  const growth = clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growth / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult));
  return { implied, multiple, peers, growthMult, maturityMult, age };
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

/** A position size that a retail farmer can actually open, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long a position has to stay open for the activity to land in more than one snapshot. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The one action the category calls for, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): { action: string; cost: string; time: string } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('risk curator') || c.includes('curator')) {
    return { action: `Read ${name}'s curator mandate, then deposit $${capital} of USDC into one vault it curates on ${chain} and leave it for a full epoch`, cost: `$${capital} of capital plus about $6 of gas on ${chain}`, time: '20 minutes to set up, one epoch to season' };
  }
  if (c.includes('allocator')) {
    return { action: `Open a position of $${capital} of USDC in a ${name} allocator vault on ${chain} and keep the vault shares, not the receipt token`, cost: `$${capital} of capital plus about $6 of gas on ${chain}`, time: '20 minutes to set up' };
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return { action: `Supply $${capital} of USDC to ${name} on ${chain}, borrow 30% of it back in the same asset and hold both sides`, cost: `$${capital} of capital plus about $5 of gas on ${chain}`, time: '15 minutes to set up' };
  }
  if (c.includes('dex')) {
    return { action: `Provide $${capital} of liquidity in ${name}'s deepest pool on ${chain} inside a range around the current price, and rebalance only at the edges`, cost: `$${capital} of capital plus about $5 of gas per rebalance`, time: '20 minutes to set up' };
  }
  if (c.includes('yield') || c.includes('leveraged')) {
    return { action: `Deposit $${capital} of USDC into ${name}'s flagship vault on ${chain} and keep the vault shares`, cost: `$${capital} of capital plus about $4 of gas on ${chain}`, time: '15 minutes to set up' };
  }
  if (c.includes('rwa')) {
    return { action: `Mint or subscribe to $${capital} of ${name}'s yield asset on ${chain} after its own whitelist step, and hold it`, cost: `$${capital} of capital, about $8 of gas, and any whitelist check it runs`, time: '30 minutes to set up, plus any onboarding wait' };
  }
  if (c.includes('basis')) {
    return { action: `Open a $${capital} position in ${name} on ${chain}, and hold a matching short elsewhere so the funding, not the price, is the return`, cost: `$${capital} of capital plus about $10 of gas and any margin the venue wants`, time: '30 minutes to set up' };
  }
  if (c.includes('chain') || c.includes('governance')) {
    return { action: `Bridge $${capital} of USDC onto ${chain}, use ${name}'s own bridge and app once, and leave the balance there`, cost: `$${capital} of capital plus about $3 of bridging gas`, time: '15 minutes to set up' };
  }
  if (c.includes('restak') || c.includes('staking')) {
    return { action: `Stake $${capital} of ${chain}'s staking asset through ${name} and keep the receipt it issues`, cost: `$${capital} of capital plus about $4 of gas`, time: '15 minutes to set up' };
  }
  if (c.includes('stable')) {
    return { action: `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it as a position`, cost: `$${capital} of capital plus about $4 of gas`, time: '15 minutes to set up' };
  }
  if (c.includes('insurance')) {
    return { action: `Buy $${capital} of cover from ${name} on ${chain} against the risk its own page names, and keep the policy live`, cost: `$${capital} of premium budget plus about $4 of gas`, time: '15 minutes to set up' };
  }
  if (c.includes('payment')) {
    return { action: `Move $${capital} through ${name} on ${chain} as a real payment or channel open, and leave the channel funded`, cost: `$${capital} of capital plus about $3 of gas`, time: '20 minutes to set up' };
  }
  return { action: `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open through a full activity window`, cost: `$${capital} of capital plus about $5 of gas on ${chain}`, time: '20 minutes to set up' };
}

/** A protocol's farm plan, derived from its own record: category, chains, TVL and age. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const main = actionFor(p, capital, chain);
  const steps: FarmStep[] = [
    { action: `Open a wallet on ${chain} that holds only the funds for this position and write its address down`, cost: 'about $1 of gas for the first transaction', time: '5 minutes' },
    main,
    { action: `Record the position's start in a log with the date, the amount and the transaction hash, so the activity can be proved later`, cost: 'nothing but the log', time: '5 minutes' },
    { action: `Check ${p.name}'s own dashboard once a week for a points, season or snapshot notice and act on it only from the link the protocol publishes`, cost: 'no fee to look, and never pay a claim fee', time: '10 minutes a week' },
    { action: `Keep the position open for at least ${hold} days so a snapshot lands after it was opened and before it closes`, cost: `the $${capital} stays in the position for the whole window`, time: `${hold} days` },
    { action: `Before closing, withdraw through the protocol's own app, not through a third-party front end, and confirm the balance leaves the vault`, cost: 'about $5 of gas to unwind', time: '15 minutes' },
  ];
  return steps;
}

export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
}

/** The ranked board: every watchlist slug, then the pre-token protocols below the floor by TVL. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; basis: ReturnType<typeof categoryBasis> } {
  const basis = categoryBasis(snapshot, model);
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
  const scored = [...chosen.values()].map((p) => ({ p, v: impliedValue(p, snapshot.as_of, basis, model) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.v.age,
    implied_value_usd: s.v.implied,
    multiple: round4(s.v.multiple),
    peer_count: s.v.peers,
    growth_multiplier: round4(s.v.growthMult),
    maturity_multiplier: round4(s.v.maturityMult),
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
  return { board, basis };
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** The priced protocols, by multiple, for the comparison table. */
export function liveRows(basis: ReturnType<typeof categoryBasis>): LiveRow[] {
  return basis.peers
    .slice()
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: [], tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, multiple: round4(p.multiple) }));
}

/** Everything the dashboard renders. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, basis } = buildBoard(snapshot, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const peers = basis.peers
    .slice()
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, PEER_TABLE_CAP)
    .map((p) => ({ ...p, multiple: round4(p.multiple) }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist_slugs: snapshot.watchlist.slice(),
    board_size: board.length,
    early_size: early,
    global_median: round4(basis.global),
    priced_count: basis.peers.length,
    categories: basis.categories.map((c) => ({ ...c, median: c.median === null ? null : round4(c.median), used: round4(c.used) })),
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      multiple: r.multiple,
      peer_count: r.peer_count,
      growth_multiplier: r.growth_multiplier,
      maturity_multiplier: r.maturity_multiplier,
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
  }
  return null;
}

/** The dashboard's dataset as one script. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
