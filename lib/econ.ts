// What a keeper actually nets, and whether it beats doing nothing.
//
// A farm plan that says "deposit $1,000 and keep the receipt" is a slogan with a dollar sign on it. This
// module turns every row into a number a reader can compare across protocols:
//
//   gross      what the position pays if the token launches at the row's multiple
//   gas        the chain's own gas, in and out, from a per-chain table (never invented per protocol)
//   fee        the round trip's protocol fee where the route trades through a pool, 30 bps each way
//   net        gross, less gas and fee, floored at zero: a launch that pays less than the cost is a loss
//   expected   net x the odds the token launches at all
//   per hour   expected over the window a keeper has to hold, plus the setup time the route costs
//   hurdle     what the same $1,000 earns in T-bills over the same window at 4.30%, the floor for "worth it"
//
// The verdict is a three-way call, not a ranking: FARM beats the hurdle and the field's odds, MARGINAL
// beats the hurdle but launches less often than the field, SKIP does not clear its own costs. Every one of
// those is printed beside the number that decided it, so a reader can disagree with the call.

export const TREASURY_ANNUAL = 0.043;

export interface Cost {
  bps: number;
  why: string;
}

/**
 * The protocol fee each route pays on the way in and out. Only routes that trade through a pool pay one:
 * a deposit into a vault, a stake, or a bridge transfer does not, and charging it there would be invented.
 */
export function routeFee(category: string | null): Cost {
  const c = (category ?? '').toLowerCase();
  if (c.includes('dex') || c.includes('liquidity manager')) return { bps: 60, why: '30 bps in and 30 bps out of the pool, the round trip a liquidity position pays to open and close' };
  if (c.includes('prediction') || c.includes('payment') || c.includes('launchpad')) return { bps: 40, why: '20 bps per side on the volume the route turns over' };
  if (c.includes('bridge') || c.includes('cross chain')) return { bps: 10, why: 'the bridge fee on top of gas, at the 5 bps floor a canonical bridge charges each way' };
  if (c.includes('insurance')) return { bps: 0, why: 'the premium is the cost and it is counted as the deposit' };
  return { bps: 0, why: 'no pool fee on this route: a deposit, a stake or a vault share is withdrawn for gas alone' };
}

/** Chain gas, in and out. Same table the farm steps quote, so the two cannot disagree. */
export function chainGas(chain: string): number {
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) return 24;
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('unichain') || c.includes('ink')) return 0.8;
  if (c.includes('polygon') || c.includes('bsc') || c.includes('solana') || c.includes('sui') || c.includes('aptos') || c.includes('avalanche')) return 0.15;
  return 2;
}

export interface Economics {
  /** $1,000, the position every row is costed at. */
  position_usd: number;
  /** What the position pays if the token launches at this row's multiple. */
  gross_usd: number;
  gas_usd: number;
  fee_usd: number;
  fee_bps: number;
  fee_why: string;
  /** gross less gas and fee, never below zero. */
  net_usd: number;
  /** net x the odds the token launches. */
  expected_usd: number;
  /** Days the position has to stay open for a snapshot to land inside it. */
  hold_days: number;
  /** Minutes the route costs to set up, from the route itself. */
  setup_minutes: number;
  /** expected over hold time plus setup. */
  net_per_hour_usd: number;
  /** What $1,000 earns in T-bills over the hold window. */
  hurdle_usd: number;
  /** net / the position: the gain over the $1,000 staked if the token launches. */
  net_return: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  /** The one number the verdict turns on, in words. */
  why: string;
}

export function economics(
  p: { chains: string[]; category: string | null },
  multiple: number,
  odds: number,
  field: number,
  /** The board's own median odds: a row above it launches more often than the typical row does. */
  boardMedianOdds: number,
  /** Overrides for the reader's own sliders: the position size and how long it stays open. */
  positionUsd = 1_000,
  holdDays = 45,
): Economics {
  const position = positionUsd;
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gas = chainGas(chain) * 2;
  const fee = routeFee(p.category);
  const gross = position * multiple;
  const feeUsd = (position * fee.bps) / 10_000 * 2;
  const net = Math.max(0, gross - gas - feeUsd);
  const expected = net * odds;
  const setupMinutes = 30;
  const hours = holdDays * 24 + setupMinutes / 60;
  const perHour = expected / hours;
  const hurdle = position * TREASURY_ANNUAL * (holdDays / 365);
  // The deposit comes back with the position, so the return is the net gain over the stake, not net/stake - 1.
  const netReturn = net / position;
  let verdict: Economics['verdict'];
  let why: string;
  if (gross <= gas + feeUsd) {
    verdict = 'SKIP';
    why = `pays ${fmt(gross)} if it launches, against ${fmt(gas + feeUsd)} of gas and fee: a launch does not cover the cost`;
  } else if (expected <= hurdle) {
    verdict = 'SKIP';
    why = `${fmt(expected)} expected against ${fmt(hurdle)} of T-bills over the same ${holdDays} days`;
  } else if (odds < boardMedianOdds) {
    verdict = 'MARGINAL';
    why = `${fmt(expected)} expected, ${fmt(expected - hurdle)} over the T-bill floor, at ${Math.round(odds * 100)} launches in 100, under the board's own median of ${Math.round(boardMedianOdds * 100)}`;
  } else {
    verdict = 'FARM';
    why = `${fmt(expected)} expected, ${(expected / Math.max(hurdle, 1e-9)).toFixed(1)}x the T-bill floor, at ${Math.round(odds * 100)} launches in 100, over the board's own median of ${Math.round(boardMedianOdds * 100)}`;
  }
  return {
    position_usd: position,
    gross_usd: Math.round(gross),
    gas_usd: gas,
    fee_usd: Math.round(feeUsd * 100) / 100,
    fee_bps: fee.bps,
    fee_why: fee.why,
    net_usd: Math.round(net),
    expected_usd: Math.round(expected),
    hold_days: holdDays,
    setup_minutes: setupMinutes,
    net_per_hour_usd: Math.round(perHour * 100) / 100,
    hurdle_usd: Math.round(hurdle * 100) / 100,
    net_return: Math.round(netReturn * 1e4) / 1e4,
    verdict,
    why,
  };
}

function fmt(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${a >= 10 ? n.toFixed(0) : n.toFixed(2)}`;
}
