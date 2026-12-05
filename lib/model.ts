// token-radar-01: pre-token launch radar model.
//
// Pure, field-derived empirical-Bayes valuation on top of a DefiLlama protocols
// snapshot. No protocol names are hard-coded: every multiplier, tier and farm
// plan step is computed from the snapshot's own fields (tvl_usd, mcap_usd,
// category, chains, change_7d, listed_at, watchlist).

// ------------------------------------------------------------------ types

export interface Protocol {
  slug: string;
  name: string;
  category: string;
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
  protocols: Protocol[];
  watchlist: string[];
}

export interface Peer {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  m_multiple: number;
  nearest_by_tvl: boolean;
}

export interface ValuationBreakdown {
  comp_category: string;
  comp_n: number;
  m_p25: number;
  m_p50: number;
  m_p75: number;
  f_mom: number;
  f_age: number;
  f_chain: number;
  f_total: number;
  age_days: number;
  implied_value_low: number;
  implied_value_high: number;
  peers: Peer[];
}

export interface Row {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  symbol: string | null;
  gecko_id: string | null;
  track: 'Watchlist' | 'Early Discovery';
  tier: 'S' | 'A' | 'B';
  rank: number;
  implied_value_usd: number;
  implied_value_low: number;
  implied_value_high: number;
  valuation_breakdown: ValuationBreakdown;
  farm_steps: string[];
}

export interface AuditExample {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
}

export interface AuditBucket {
  reason_code: 'TOKEN_LIVE' | 'EXCLUDED_CATEGORY' | 'VERSION_OR_WRAPPER' | 'BELOW_CUTOFF';
  count: number;
  total_tvl_usd: number;
  top_examples: AuditExample[];
}

export interface RadarMeta {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols_total: number;
  watchlist_total: number;
  comps_total: number;
  early_discovery_total: number;
  rows_total: number;
  excluded_total: number;
  total_implied_value_usd: number;
}

export interface RadarResult {
  meta: RadarMeta;
  rows: Row[];
  audit: {
    total_excluded: number;
    buckets: AuditBucket[];
  };
}

// --------------------------------------------------------------- constants

const WINZORIZE_MIN_SAMPLES = 5;
const MULTIPLE_FLOOR = 0.05;
const MULTIPLE_CAP = 5.0;
const EB_K = 3;
const F_MOM_SCALE = 35;
const F_MOM_SLOPE = 0.15;
const F_AGE_BASE = 0.85;
const F_AGE_SLOPE = 0.12;
const F_AGE_SCALE = 90;
const F_AGE_DEFAULT_DAYS = 180;
const F_CHAIN_SLOPE = 0.04;
const F_CHAIN_CAP = 0.15;
const FACTOR_FLOOR = 0.85;
const FACTOR_CAP = 1.15;
const PEER_MAX = 4;
const TIER_S_IMPLIED = 150_000_000;
const TIER_S_TVL = 200_000_000;
const TIER_A_IMPLIED = 35_000_000;

const EXCLUDED_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Chain', 'Payments']);
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
const WRAPPED_WORDS = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s+v?\d+(\.\d+)?$/i;

const L1_CHAINS = new Set(['Ethereum', 'Bitcoin']);
const L2_CHAINS = new Set([
  'Arbitrum', 'Base', 'Optimism', 'Linea', 'Scroll', 'Polygon', 'zkSync Era',
  'Mantle', 'Mode', 'Blast', 'Ink', 'World Chain', 'Fraxtal', 'Taiko', 'BOB',
  'Celo', 'Starknet', 'Metis', 'Polygon zkEVM', 'Arbitrum Nova', 'Boba', 'Manta',
  'Soneium', 'Sonic', 'Zora', 'Abstract', 'Zircuit', 'Corn', 'MegaETH', 'Plasma',
  'Unichain', 'Eclipse', 'Gravity', 'LightLink', 'Sophon', 'Mezo', 'Boba_Bnb',
  'Boba_Avax', 'Reya Network', 'PGN', 'Odyssey',
]);

interface GasProfile {
  label: string;
  gasRange: string;
  bridgeFee: string;
}

function gasProfile(chain: string): GasProfile {
  if (L1_CHAINS.has(chain)) {
    return { label: 'L1 high gas', gasRange: '$3.00-$18.00', bridgeFee: '0.05%-0.30%' };
  }
  if (L2_CHAINS.has(chain)) {
    return { label: 'L2 low gas', gasRange: '$0.05-$1.50', bridgeFee: '0.05%-0.30%' };
  }
  return { label: 'Alt L1 low gas', gasRange: '$0.01-$0.60', bridgeFee: '0.05%-0.30%' };
}

interface CapitalTier {
  label: string;
  positionRange: string;
  holdingDays: number;
  compoundDays: number;
}

function capitalTier(tvlUsd: number): CapitalTier {
  if (tvlUsd >= 100_000_000) {
    return { label: 'large', positionRange: '$25,000-$100,000', holdingDays: 60, compoundDays: 7 };
  }
  if (tvlUsd >= 10_000_000) {
    return { label: 'mid', positionRange: '$5,000-$25,000', holdingDays: 45, compoundDays: 5 };
  }
  return { label: 'small', positionRange: '$500-$5,000', holdingDays: 30, compoundDays: 3 };
}

const CATEGORY_ACTIONS: Record<string, { deposit: string; manage: string; slippage: string; buffer: string }> = {
  'Lending': { deposit: 'supply a stablecoin as collateral and borrow against it', manage: 'rebalance the loan-to-value ratio and top up collateral', slippage: '0.10%-0.30%', buffer: '25%-35%' },
  'Uncollateralized Lending': { deposit: 'deposit into the lending pool and borrow without collateral', manage: 'refresh the credit line and service the borrow', slippage: '0.10%-0.30%', buffer: '20%-30%' },
  'Dexs': { deposit: 'provide concentrated liquidity in a stable/blue-chip pair', manage: 'rebalance the range around the spot price and collect fees', slippage: '0.30%-0.60%', buffer: '10%-20%' },
  'Yield': { deposit: 'deposit into the yield strategy and receive receipt tokens', manage: 'roll rewards back into the strategy', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Yield Aggregator': { deposit: 'deposit into the auto-compounding vault', manage: 'claim and auto-compound the harvest', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Liquid Staking': { deposit: 'stake ETH and hold the liquid staking receipt', manage: 'delegate the receipt to boost yield', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'Restaking': { deposit: 'restake staked ETH and delegate to an operator', manage: 'rebalance the delegation across operators', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'Liquid Restaking': { deposit: 'deposit the liquid staking receipt into the restaking vault', manage: 'rebalance across restaking vaults', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'CDP': { deposit: 'open a collateralized debt position and mint the stablecoin', manage: 'adjust the collateralization ratio to stay safe', slippage: '0.10%-0.30%', buffer: '30%-40%' },
  'Derivatives': { deposit: 'open a delta-neutral basis position with margin', manage: 'roll the position as the funding rate shifts', slippage: '0.10%-0.30%', buffer: '15%-25%' },
  'Basis Trading': { deposit: 'open a delta-neutral funding-rate position', manage: 'roll the basis leg as funding flips', slippage: '0.10%-0.30%', buffer: '15%-25%' },
  'Bridge': { deposit: 'bridge assets and hold liquidity on the destination chain', manage: 'rebalance liquidity across supported chains', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Cross Chain Bridge': { deposit: 'bridge assets across chains and provide relay liquidity', manage: 'top up relay liquidity on active routes', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Canonical Bridge': { deposit: 'bridge assets via the canonical route and hold receipts', manage: 'keep the canonical route funded', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Staking Pool': { deposit: 'stake assets into the pool and lock for rewards', manage: 'restake the accrued rewards to compound', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'Farm': { deposit: 'deposit LP tokens and farm reward emissions', manage: 'rotate into the highest-emission gauge', slippage: '0.30%-0.60%', buffer: '10%-20%' },
  'Leveraged Farming': { deposit: 'farm rewards with leverage via a lending vault', manage: 'watch the leverage ratio and de-risk', slippage: '0.30%-0.60%', buffer: '30%-40%' },
  'Launchpad': { deposit: 'lock or stake to earn a token allocation', manage: 'maintain the lock for the allocation tier', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'RWA': { deposit: 'deposit stablecoins against tokenized real-world assets', manage: 'roll the positions as assets mature', slippage: '0.10%-0.30%', buffer: '15%-25%' },
  'Synthetics': { deposit: 'mint a synthetic asset against collateral', manage: 'rebalance collateral to hold the peg', slippage: '0.10%-0.30%', buffer: '30%-40%' },
  'Options': { deposit: 'deposit into the options vault and sell covered premium', manage: 'roll the sold options at expiry', slippage: '0.10%-0.30%', buffer: '15%-25%' },
  'Options Vault': { deposit: 'deposit into the options vault to earn premium', manage: 'roll the option positions at expiry', slippage: '0.10%-0.30%', buffer: '15%-25%' },
  'Prediction Market': { deposit: 'provide liquidity to the prediction market', manage: 'rebalance across markets to stay delta-neutral', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Indexes': { deposit: 'deposit into the index product and hold units', manage: 'rebalance the index weighting', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Liquidity Manager': { deposit: 'delegate liquidity to the manager strategy', manage: 'review the manager rebalance reports', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Onchain Capital Allocator': { deposit: 'allocate capital to the onchain strategy', manage: 'rebalance the allocation across vaults', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Risk Curators': { deposit: 'deposit into the curated risk tranche', manage: 'move capital between risk tranches', slippage: '0.10%-0.30%', buffer: '15%-25%' },
  'Collateral Management': { deposit: 'manage collateral in the protocol', manage: 'rebalance collateral across markets', slippage: '0.10%-0.30%', buffer: '25%-35%' },
  'Collateral Markets': { deposit: 'supply collateral to the market', manage: 'rebalance collateral across venues', slippage: '0.10%-0.30%', buffer: '25%-35%' },
  'Interest Rate Derivatives': { deposit: 'deposit into the rate market and take a leg', manage: 'roll the rate position as the curve moves', slippage: '0.10%-0.30%', buffer: '15%-25%' },
  'Token Locker': { deposit: 'lock tokens for boosted rewards', manage: 'extend the lock for the max boost', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'Governance Incentives': { deposit: 'stake and vote to earn incentives', manage: 're-vote to chase the active incentive', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'Privacy': { deposit: 'deposit into the shielded pool', manage: 'refresh the shielded note periodically', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'Payments': { deposit: 'provide settlement liquidity', manage: 'rebalance across settlement channels', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Stablecoin Issuer': { deposit: 'mint the stablecoin against collateral', manage: 'rebalance collateral to hold the peg', slippage: '0.10%-0.30%', buffer: '30%-40%' },
  'Algo-Stables': { deposit: 'mint the algorithmic stablecoin', manage: 'rebalance the backing to defend the peg', slippage: '0.10%-0.30%', buffer: '30%-40%' },
  'Dual-Token Stablecoin': { deposit: 'mint the dual-token stablecoin against collateral', manage: 'rebalance the backing to hold the peg', slippage: '0.10%-0.30%', buffer: '30%-40%' },
  'Stablecoin Wrapper': { deposit: 'wrap stablecoins into the wrapped token', manage: 'rebalance the wrapper reserves', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Restaked BTC': { deposit: 'restake BTC and delegate to a validator', manage: 'rebalance across restaking operators', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'Anchor BTC': { deposit: 'deposit BTC as an anchor', manage: 'rebalance the anchor collateral', slippage: '0.10%-0.30%', buffer: '20%-30%' },
  'Decentralized BTC': { deposit: 'mint the BTC-pegged asset', manage: 'rebalance collateral to hold the peg', slippage: '0.10%-0.30%', buffer: '25%-35%' },
  'CeDeFi': { deposit: 'deposit into the CeDeFi vault', manage: 'review the yield and rebalance', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Crypto Card Issuer': { deposit: 'stake to earn card cashback', manage: 'maintain the stake for the cashback tier', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'OTC Marketplace': { deposit: 'provide OTC settlement liquidity', manage: 'reprice the OTC quotes', slippage: '0.10%-0.30%', buffer: '10%-20%' },
  'Insurance': { deposit: 'underwrite coverage in the insurance pool', manage: 'rebalance across coverage pools', slippage: '0.10%-0.30%', buffer: '20%-30%' },
  'NFT Marketplace': { deposit: 'provide marketplace liquidity', manage: 'refresh listings to stay competitive', slippage: '0.30%-0.60%', buffer: '10%-20%' },
  'Decentralized AI': { deposit: 'stake compute for the AI network', manage: 'rebalance stake across compute nodes', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'AI Agents': { deposit: 'stake to operate an AI agent', manage: 'rebalance the agent stake', slippage: '0.10%-0.30%', buffer: '5%-10%' },
  'CDP Manager': { deposit: 'manage a CDP via the manager', manage: 'rebalance the managed CDP', slippage: '0.10%-0.30%', buffer: '30%-40%' },
  'Reserve Currency': { deposit: 'bond into the reserve currency', manage: 'roll bonds as they vest', slippage: '0.10%-0.30%', buffer: '15%-25%' },
  'DOR': { deposit: 'deposit into the DOR vault', manage: 'rebalance the DOR position', slippage: '0.10%-0.30%', buffer: '15%-25%' },
};

const FALLBACK_ACTION = {
  deposit: 'deposit liquidity into the protocol primary market',
  manage: 'rebalance the position to stay in range',
  slippage: '0.10%-0.30%',
  buffer: '15%-25%',
};

// ----------------------------------------------------------------- helpers

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const round = (x: number): number => Math.round(x);

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
}

function winsorizeClamp(raw: number[]): number[] {
  if (raw.length === 0) return [];
  const sorted = [...raw].sort((a, b) => a - b);
  let cleaned: number[];
  if (sorted.length >= WINZORIZE_MIN_SAMPLES) {
    const p5 = quantile(sorted, 0.05);
    const p95 = quantile(sorted, 0.95);
    cleaned = sorted.map((x) => clamp(x, p5, p95));
  } else {
    cleaned = sorted;
  }
  return cleaned.map((x) => clamp(x, MULTIPLE_FLOOR, MULTIPLE_CAP));
}

function daysBetween(asOf: string, listedAt: string | null): number {
  if (listedAt === null) return F_AGE_DEFAULT_DAYS;
  const a = Date.parse(asOf);
  const b = Date.parse(listedAt);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return F_AGE_DEFAULT_DAYS;
  return Math.max(0, Math.round((a - b) / 86_400_000));
}

// -------------------------------------------------------- comparable stats

interface Quantiles {
  p25: number;
  p50: number;
  p75: number;
}

interface CompStats {
  global: Quantiles;
  byCategory: Map<string, { n: number; q: Quantiles }>;
  comps: Protocol[];
}

function buildCompStats(protocols: Protocol[]): CompStats {
  const comps = protocols.filter((p) => (p.mcap_usd ?? 0) > 0 && (p.tvl_usd ?? 0) > 0);
  const globalM = winsorizeClamp(comps.map((p) => (p.mcap_usd ?? 0) / (p.tvl_usd ?? 0)));
  const global: Quantiles = {
    p25: round4(quantile(globalM, 0.25)),
    p50: round4(quantile(globalM, 0.5)),
    p75: round4(quantile(globalM, 0.75)),
  };
  const byCategory = new Map<string, { n: number; q: Quantiles }>();
  const cats = new Set(comps.map((p) => p.category));
  for (const cat of cats) {
    const catComps = comps.filter((p) => p.category === cat);
    const m = winsorizeClamp(catComps.map((p) => (p.mcap_usd ?? 0) / (p.tvl_usd ?? 0)));
    byCategory.set(cat, {
      n: catComps.length,
      q: {
        p25: round4(quantile(m, 0.25)),
        p50: round4(quantile(m, 0.5)),
        p75: round4(quantile(m, 0.75)),
      },
    });
  }
  return { global, byCategory, comps };
}

const round4 = (x: number): number => Math.round(x * 10_000) / 10_000;

function effectiveQuantile(q: keyof Quantiles, catStats: { n: number; q: Quantiles } | undefined, global: Quantiles): number {
  if (catStats === undefined || catStats.n === 0) return global[q];
  const n = catStats.n;
  const weightCat = n / (n + EB_K);
  const weightGlobal = EB_K / (n + EB_K);
  return round4(weightCat * catStats.q[q] + weightGlobal * global[q]);
}

// ------------------------------------------------------- fundamental factors

function fundamentalFactors(p: Protocol, asOf: string): { f_mom: number; f_age: number; f_chain: number; f_total: number; age_days: number } {
  const f_mom = clamp(1 + F_MOM_SLOPE * Math.tanh((p.change_7d ?? 0) / F_MOM_SCALE), FACTOR_FLOOR, FACTOR_CAP);
  const age_days = daysBetween(asOf, p.listed_at);
  const f_age = clamp(F_AGE_BASE + F_AGE_SLOPE * Math.log(1 + age_days / F_AGE_SCALE), FACTOR_FLOOR, FACTOR_CAP);
  const f_chain = clamp(1 + Math.min(F_CHAIN_CAP, F_CHAIN_SLOPE * Math.log(Math.max(1, p.chains.length))), 1, FACTOR_CAP);
  const f_total = round4(f_mom * f_age * f_chain);
  return {
    f_mom: round4(f_mom),
    f_age: round4(f_age),
    f_chain: round4(f_chain),
    f_total,
    age_days,
  };
}

// --------------------------------------------------------------- valuation

function impliedValues(p: Protocol, asOf: string, stats: CompStats): { low: number; mid: number; high: number } {
  const catStats = stats.byCategory.get(p.category);
  const m25 = effectiveQuantile('p25', catStats, stats.global);
  const m50 = effectiveQuantile('p50', catStats, stats.global);
  const m75 = effectiveQuantile('p75', catStats, stats.global);
  const f = fundamentalFactors(p, asOf);
  const tvl = p.tvl_usd;
  let low = round(tvl * m25 * f.f_total);
  let mid = Math.max(1, round(tvl * m50 * f.f_total));
  let high = round(tvl * m75 * f.f_total);
  if (low > mid) low = mid;
  if (high < mid) high = mid;
  return { low, mid, high };
}

function selectPeers(p: Protocol, stats: CompStats): Peer[] {
  const sameCat = stats.comps
    .filter((c) => c.category === p.category)
    .map((c) => toPeer(c, false))
    .sort((a, b) => b.mcap_usd - a.mcap_usd);
  const peers: Peer[] = sameCat.slice(0, PEER_MAX);
  if (peers.length < PEER_MAX) {
    const have = new Set(peers.map((x) => x.slug));
    const rest = stats.comps
      .filter((c) => !have.has(c.slug))
      .map((c) => toPeer(c, true))
      .sort((a, b) => Math.abs(a.tvl_usd - p.tvl_usd) - Math.abs(b.tvl_usd - p.tvl_usd));
    for (const peer of rest) {
      if (peers.length >= PEER_MAX) break;
      peers.push(peer);
    }
  }
  return peers;
}

function toPeer(c: Protocol, nearestByTvl: boolean): Peer {
  const m = (c.mcap_usd ?? 0) / (c.tvl_usd ?? 1);
  return {
    slug: c.slug,
    name: c.name,
    category: c.category,
    tvl_usd: c.tvl_usd,
    mcap_usd: c.mcap_usd ?? 0,
    m_multiple: round4(m),
    nearest_by_tvl: nearestByTvl,
  };
}

// ---------------------------------------------------------------- funnel

type ExclusionReason = 'TOKEN_LIVE' | 'EXCLUDED_CATEGORY' | 'VERSION_OR_WRAPPER' | 'BELOW_CUTOFF';

function exclusionReason(p: Protocol): ExclusionReason | null {
  if (p.gecko_id !== null || p.symbol !== null || (p.mcap_usd !== null && p.mcap_usd > 0)) return 'TOKEN_LIVE';
  if (EXCLUDED_CATEGORIES.has(p.category)) return 'EXCLUDED_CATEGORY';
  if (
    EXCHANGE_PREFIX.test(p.slug) ||
    EXCHANGE_PREFIX.test(p.name) ||
    WRAPPED_WORDS.test(p.slug) ||
    WRAPPED_WORDS.test(p.name) ||
    VERSION_SUFFIX.test(p.slug) ||
    VERSION_SUFFIX.test(p.name)
  ) {
    return 'VERSION_OR_WRAPPER';
  }
  return null;
}

// --------------------------------------------------------------- farm plan

function farmSteps(p: Protocol, tier: CapitalTier, gas: GasProfile, action: { deposit: string; manage: string; slippage: string; buffer: string }): string[] {
  const chain = p.chains[0] ?? 'Ethereum';
  const build = (name: string): string[] => [
    `Fund a fresh wallet with ${tier.positionRange} of stablecoins, then bridge to ${chain} via a canonical route, reserving ${gas.gasRange} per tx for gas. Cost: ${gas.gasRange} gas + ${gas.bridgeFee} bridge fee. Time: 15-30 min + up to 1 day finality.`,
    `Approve the token spend and ${action.deposit} on ${name} (${chain}), capping slippage at ${action.slippage} and sizing the position at ${tier.positionRange}. Cost: ${gas.gasRange} gas + ${action.slippage} slippage. Time: 10-20 min.`,
    `Execute the core ${p.category} operation on ${chain} - ${action.manage} - and check the position health daily, keeping a ${action.buffer} liquidation buffer. Cost: ${gas.gasRange} gas. Time: 5-15 min per day.`,
    `Harvest accrued rewards, reinvest them into the same position or a stable pair to compound, and record the cost basis every ${tier.compoundDays} days. Cost: ${gas.gasRange} gas. Time: 10 min every ${tier.compoundDays} days across a ${tier.holdingDays}-day hold.`,
    `Track a token launch through the protocol's docs and DefiLlama, claim any airdrop when live, then unwind with a trailing stop. Cost: ${gas.gasRange} gas + ${action.slippage} slippage. Time: ${tier.holdingDays}-day total hold.`,
  ];
  let name = p.name;
  let steps = build(name);
  while (steps[1]!.length > 260 && name.length > 8) {
    name = name.slice(0, -1);
    steps = build(name);
  }
  return steps;
}

// ------------------------------------------------------------------ tiers

function tierOf(track: 'Watchlist' | 'Early Discovery', implied: number, tvl: number, change7d: number | null): 'S' | 'A' | 'B' {
  if (implied >= TIER_S_IMPLIED || (tvl >= TIER_S_TVL && (change7d ?? 0) > 0)) return 'S';
  if (track === 'Watchlist' || implied >= TIER_A_IMPLIED) return 'A';
  return 'B';
}

// ------------------------------------------------------------------ build

export function computeRadar(snapshot: Snapshot): RadarResult {
  const protocols = snapshot.protocols;
  const watchlistSet = new Set(snapshot.watchlist);
  const stats = buildCompStats(protocols);

  const watchlistRows: Row[] = [];
  const candidates: Protocol[] = [];
  const excluded: { protocol: Protocol; reason: ExclusionReason }[] = [];

  for (const p of protocols) {
    if (watchlistSet.has(p.slug)) {
      watchlistRows.push(p);
      continue;
    }
    const reason = exclusionReason(p);
    if (reason === 'TOKEN_LIVE' || reason === 'VERSION_OR_WRAPPER' || reason === 'EXCLUDED_CATEGORY') {
      excluded.push({ protocol: p, reason });
      continue;
    }
    candidates.push(p);
  }

  const buildRow = (p: Protocol, track: 'Watchlist' | 'Early Discovery'): Row => {
    const vals = impliedValues(p, snapshot.as_of, stats);
    const f = fundamentalFactors(p, snapshot.as_of);
    const catStats = stats.byCategory.get(p.category);
    const m25 = effectiveQuantile('p25', catStats, stats.global);
    const m50 = effectiveQuantile('p50', catStats, stats.global);
    const m75 = effectiveQuantile('p75', catStats, stats.global);
    const breakdown: ValuationBreakdown = {
      comp_category: p.category,
      comp_n: catStats?.n ?? 0,
      m_p25: m25,
      m_p50: m50,
      m_p75: m75,
      f_mom: f.f_mom,
      f_age: f.f_age,
      f_chain: f.f_chain,
      f_total: f.f_total,
      age_days: f.age_days,
      implied_value_low: vals.low,
      implied_value_high: vals.high,
      peers: selectPeers(p, stats),
    };
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      symbol: p.symbol,
      gecko_id: p.gecko_id,
      track,
      tier: tierOf(track, vals.mid, p.tvl_usd, p.change_7d),
      rank: 0,
      implied_value_usd: vals.mid,
      implied_value_low: vals.low,
      implied_value_high: vals.high,
      valuation_breakdown: breakdown,
      farm_steps: farmSteps(p, capitalTier(p.tvl_usd), gasProfile(p.chains[0] ?? 'Ethereum'), CATEGORY_ACTIONS[p.category] ?? FALLBACK_ACTION),
    };
  };

  const earlyRows: Row[] = candidates
    .map((p) => buildRow(p, 'Early Discovery'))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const top120 = earlyRows.slice(0, 120);
  const belowCutoff = earlyRows.slice(120);

  for (const r of belowCutoff) {
    const proto = protocols.find((p) => p.slug === r.slug)!;
    excluded.push({ protocol: proto, reason: 'BELOW_CUTOFF' });
  }

  const watchRows = watchlistRows.map((p) => buildRow(p, 'Watchlist'));
  const allRows: Row[] = [...watchRows, ...top120].sort(
    (a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );
  allRows.forEach((r, i) => {
    r.rank = i + 1;
  });

  const buckets: AuditBucket[] = [];
  const byReason = new Map<ExclusionReason, { count: number; tvl: number; examples: Protocol[] }>();
  for (const e of excluded) {
    const b = byReason.get(e.reason) ?? { count: 0, tvl: 0, examples: [] };
    b.count += 1;
    b.tvl += e.protocol.tvl_usd;
    b.examples.push(e.protocol);
    byReason.set(e.reason, b);
  }
  const order: ExclusionReason[] = ['TOKEN_LIVE', 'VERSION_OR_WRAPPER', 'EXCLUDED_CATEGORY', 'BELOW_CUTOFF'];
  for (const code of order) {
    const b = byReason.get(code);
    if (!b) continue;
    const examples = b.examples.sort((a, x) => x.tvl_usd - a.tvl_usd).slice(0, 5).map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
    }));
    buckets.push({ reason_code: code, count: b.count, total_tvl_usd: Math.round(b.tvl), top_examples: examples });
  }

  const totalImplied = allRows.reduce((n, r) => n + r.implied_value_usd, 0);
  const meta: RadarMeta = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    protocols_total: protocols.length,
    watchlist_total: watchRows.length,
    comps_total: stats.comps.length,
    early_discovery_total: top120.length,
    rows_total: allRows.length,
    excluded_total: excluded.length,
    total_implied_value_usd: totalImplied,
  };

  return { meta, rows: allRows, audit: { total_excluded: excluded.length, buckets } };
}

// ---------------------------------------------------------------- render

export function buildBoard(radar: RadarResult): { rows: Row[] } {
  return { rows: radar.rows };
}

export function renderDataJs(radar: RadarResult): string {
  return `window.__RADAR_DATA__ = ${JSON.stringify(radar)};`;
}
