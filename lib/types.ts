// The snapshot's own shape, and the board's.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface Peer {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  log_multiple: number;
}

export interface CategoryBasis {
  category: string;
  peers: number;
  weight: number;
  median: number;
  centre: number;
  sigma: number;
  p10: number;
  p90: number;
  used: number;
  dispersion: number;
}

export interface Row {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  /** What $1,000 of position is worth if the token launches, at this row's multiple. */
  launch_value_usd: number;
  /** launch_value_usd x the odds it launches: the number the board is ranked on. */
  implied_value_usd: number;
  value_p10_usd: number;
  value_p90_usd: number;
  multiple: number;
  peer_count: number;
  odds: number;
  odds_lo: number;
  odds_hi: number;
  odds_lift: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

export interface RadarOdds {
  features: string[];
  weights: number[];
  held_out: { auc: number; brier: number; folds: number; seeds: number };
  in_sample: { auc: number; brier: number };
  field_rate: number;
  lift_median: number;
}

export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist_size: number;
  watchlist_slugs: string[];
  board_size: number;
  early_size: number;
  priced_count: number;
  field_median: number;
  sigma: number;
  model: Record<string, number | string>;
  odds: RadarOdds;
  validation: { rows: number; models: { key: string; title: string; mae_log: number; within_2x: number }[] };
  size_curve: { slope: number; intercept: number; r2: number; rows: number };
  categories: (CategoryBasis & { rate_yes: number })[];
  rows: Row[];
  live: LiveRow[];
  peers: Peer[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}
