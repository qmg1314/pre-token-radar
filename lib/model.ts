// Pre-Token Radar model.
//
// The board ranks protocols that record no token in the sealed snapshot.
// It never claims a protocol has no token anywhere: DefiLlama's record is
// the evidence available, and the dashboard says "records no token".
//
// Implied value is derived from the snapshot itself, not a name list:
//   TVL x category multiple x maturity x momentum x chain breadth
// The category multiple is the median market-cap/TVL of already-trading
// protocols in the same category, winsorised and shrunk toward the global
// median so a category with one wild comparable cannot dominate the board.

export interface Protocol {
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
  protocols: Protocol[];
  watchlist: string[];
}

export interface Factors {
  multiple: number;
  comparables: number;
  maturity: number;
  momentum: number;
  breadth: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  segment: 'watchlist' | 'early';
  factors: Factors;
  scenario_low_usd: number;
  scenario_high_usd: number;
  confidence: 'High' | 'Medium' | 'Low';
}

export interface Benchmark {
  name: string;
  symbol: string;
  category: string;
  chain: string;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

const round = (value: number, places: number): number => {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
};

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const recordsNoToken = (p: Protocol): boolean => !p.gecko_id && !p.symbol;
export const alreadyTrading = (p: Protocol): boolean => Boolean(p.gecko_id || p.symbol);

// Products of a token that already trades, and centralised exchanges, are
// not credible pre-token subjects even when their own record has no token.
// This is a category/name-pattern screen, applied the same way to every
// protocol; the watchlist itself is always carried through untouched.
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

export function isExcludedProduct(p: Protocol): boolean {
  if (p.category && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  if (/\s(v\d+|\d+\.0)$/i.test(p.name)) return true;
  return false;
}

export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const days = Math.floor((Date.parse(asOf) - Date.parse(listedAt)) / 86_400_000);
  return Number.isFinite(days) ? Math.max(0, days) : null;
}

// Category multiples from protocols whose token already trades and whose
// market cap is recorded. Ratios are winsorised to [0.01, 2] before the
// median, then shrunk toward the global median with a prior weight of 6.
export function categoryMultiples(snapshot: Snapshot): {
  globalMedian: number;
  benchmarkCount: number;
  byCategory: Map<string, { multiple: number; comparables: number }>;
} {
  const trading = snapshot.protocols.filter(
    (p) => alreadyTrading(p) && p.mcap_usd && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const ratio = (p: Protocol): number => clamp((p.mcap_usd as number) / p.tvl_usd, 0.01, 2);
  const globalMedian = median(trading.map(ratio));
  const grouped = new Map<string, number[]>();
  for (const p of trading) {
    const key = p.category ?? 'Other';
    grouped.set(key, [...(grouped.get(key) ?? []), ratio(p)]);
  }
  const byCategory = new Map<string, { multiple: number; comparables: number }>();
  for (const [category, ratios] of grouped) {
    const categoryMedian = median(ratios);
    const shrunk = Math.exp(
      (ratios.length * Math.log(categoryMedian) + 6 * Math.log(globalMedian)) /
        (ratios.length + 6),
    );
    byCategory.set(category, {
      multiple: round(clamp(shrunk, 0.04, 0.85), 4),
      comparables: ratios.length,
    });
  }
  return { globalMedian: round(globalMedian, 4), benchmarkCount: trading.length, byCategory };
}

// How long a protocol has run while recording no token. Longer survival is
// evidence the record behind a future launch is real, with diminishing
// returns; an unknown listing date gets a neutral, slightly cautious factor.
export function maturityFactor(age: number | null): number {
  if (age === null) return 0.9;
  return round(0.82 + 0.18 * (1 - Math.exp(-age / 730)), 4);
}

// Seven-day TVL change, damped with tanh so one noisy week (often just the
// market moving) cannot swamp TVL and the category multiple.
export function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  return round(1 + 0.25 * Math.tanh(clamp(change7d, -40, 40) / 15), 4);
}

export function breadthFactor(chainCount: number): number {
  return round(0.96 + 0.02 * Math.min(Math.log2(Math.max(1, chainCount)), 4), 4);
}

export function explainValue(
  p: Protocol,
  asOf: string,
  multiples: ReturnType<typeof categoryMultiples>,
): { implied: number; factors: Factors; age: number | null } {
  const category = p.category ?? 'Other';
  const bench = multiples.byCategory.get(category) ?? {
    multiple: round(clamp(multiples.globalMedian, 0.04, 0.85), 4),
    comparables: 0,
  };
  const age = ageDays(p.listed_at, asOf);
  const factors: Factors = {
    multiple: bench.multiple,
    comparables: bench.comparables,
    maturity: maturityFactor(age),
    momentum: momentumFactor(p.change_7d),
    breadth: breadthFactor(p.chains.length),
  };
  const implied = Math.max(
    1,
    Math.round(
      p.tvl_usd * factors.multiple * factors.maturity * factors.momentum * factors.breadth,
    ),
  );
  return { implied, factors, age };
}

const CHAIN_GAS: Record<string, string> = {
  Ethereum: '$5-$30 per transaction',
  Bitcoin: '$2-$20 per transaction',
  Tron: '$1-$5 per transaction',
  Solana: 'under $0.10 per transaction',
  Base: '$0.05-$1 per transaction',
  Arbitrum: '$0.05-$1 per transaction',
  Optimism: '$0.05-$1 per transaction',
  Polygon: '$0.01-$0.50 per transaction',
  Binance: '$0.10-$1 per transaction',
  Avalanche: '$0.10-$2 per transaction',
  Sui: 'under $0.10 per transaction',
  Monad: '$0.01-$0.50 per transaction',
};

const CATEGORY_ACTION: Record<string, string> = {
  Dexs: 'make two genuine swaps, then add a small two-sided liquidity position and leave it for at least 30 days',
  Lending: 'supply a major asset, borrow a small amount against it for a week, then repay in full; do not loop leverage',
  Derivatives: 'open one small, fully-collateralised position, hold it for several days, then close it and record fees paid',
  'Prediction Market': 'place a few small, genuine trades in liquid markets and hold at least one to resolution',
  RWA: 'check minimums, KYC and region rules first; if eligible, buy the smallest sensible position and hold it for 30+ days',
  Yield: 'deposit into a core vault, claim or compound any rewards weekly, and keep the position for at least 30 days',
  'Yield Aggregator': 'deposit into a core vault, claim or compound any rewards weekly, and keep the position for at least 30 days',
  'Risk Curators': 'deposit into a curated vault through the underlying market, keep it 30+ days, and track the curator fee and allocation changes',
  'Onchain Capital Allocator': 'deposit into a core strategy vault, keep it 30+ days, and record strategy, fees and any points balance weekly',
  CDP: 'open a small, over-collateralised position, mint a modest amount, and keep the health factor comfortably above liquidation',
  'Basis Trading': 'run a small delta-neutral position only if you can monitor funding daily; otherwise make a test deposit and stop',
  Restaking: 'restake a small amount through the official flow, choose one operator, and leave it delegated for at least 30 days',
  Chain: 'bridge a small amount in, use two native apps, and keep a balance active for at least 30 days',
  Payments: 'make several small genuine payments or transfers through the network over four separate weeks',
  Indexes: 'buy a small position in a core index product and hold it for at least 30 days',
  Insurance: 'buy the smallest sensible cover policy or provide a small amount of underwriting capital for one full term',
};

export function farmSteps(p: Protocol, asOf: string): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const gas = CHAIN_GAS[chain] ?? 'a $1-$10 gas budget per session';
  const test = p.tvl_usd >= 100_000_000 ? '$50' : p.tvl_usd >= 25_000_000 ? '$25' : '$10-$25';
  const build =
    p.tvl_usd >= 100_000_000 ? '$500-$2,500' : p.tvl_usd >= 25_000_000 ? '$250-$1,000' : '$100-$500';
  const action =
    CATEGORY_ACTION[p.category ?? ''] ??
    'use the core product with a small position, keep it active for at least 30 days, and record every fee paid';
  const caution =
    p.change_7d !== null && p.change_7d <= -10
      ? ` TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in seven days, so start at the test size only.`
      : '';
  return [
    `Verify ${p.name} from its official app and docs before depositing: the snapshot records no token as of ${asOf}. Check for points, quests, eligibility and region rules. Cost $0, about 10 minutes.`,
    `Start on ${chain} with a ${test} test: ${action}. Budget ${gas}; only scale toward ${build} after the test withdrawal or claim works. About 20-40 minutes.`,
    `Repeat genuine use weekly for 8-12 weeks, about 15 minutes a week: vary amounts and timing naturally, keep one wallet, and do not wash-trade or split into sybil wallets. Budget ${gas} per session.`,
    `Cap total exposure at ${build} until a token or points programme is confirmed, and review in 30 days. Halve or exit if TVL falls another 20% in a week or the terms change.${caution} Cost $0, about 10 minutes.`,
    `Keep a log of dates, wallet, transaction hashes, amounts and screenshots of any points balance, then check official channels weekly for a claim window. Cost $0, about 5 minutes a week.`,
  ];
}

function confidenceFor(factors: Factors, age: number | null, change7d: number | null): BoardRow['confidence'] {
  let score = factors.comparables >= 5 ? 2 : factors.comparables >= 2 ? 1 : 0;
  if (age !== null) score += 1;
  if (change7d !== null) score += 1;
  return score >= 4 ? 'High' : score >= 2 ? 'Medium' : 'Low';
}

// Board composition: every watchlist protocol, plus every credible
// pre-token protocol below the watchlist floor. Names at or above the floor
// that the watchlist left out stay out: the snapshot's rule already screened
// them as a parent, wrapped/staked product, exchange or version, and the
// radar's job is to add the early names below the floor instead.
export function buildBoard(snapshot: Snapshot): {
  rows: BoardRow[];
  benchmarks: Benchmark[];
  globalMedian: number;
  benchmarkCount: number;
} {
  const multiples = categoryMultiples(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const selected = snapshot.protocols.filter((p) => {
    if (watchlist.has(p.slug)) return true;
    return recordsNoToken(p) && !isExcludedProduct(p) && p.tvl_usd < snapshot.floor_usd;
  });
  const scored = selected.map((p) => {
    const { implied, factors, age } = explainValue(p, snapshot.as_of, multiples);
    return { p, implied, factors, age };
  });
  scored.sort(
    (a, b) =>
      b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1),
  );
  const rows: BoardRow[] = scored.map(({ p, implied, factors, age }, index) => ({
    slug: p.slug,
    name: p.name,
    rank: index + 1,
    implied_value_usd: implied,
    farm_steps: farmSteps(p, snapshot.as_of),
    category: p.category ?? 'Other',
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: age,
    watchlist: watchlist.has(p.slug),
    segment: watchlist.has(p.slug) ? 'watchlist' : 'early',
    factors,
    scenario_low_usd: Math.round(implied * 0.55),
    scenario_high_usd: Math.round(implied * 1.8),
    confidence: confidenceFor(factors, age, p.change_7d),
  }));
  const benchmarks = snapshot.protocols
    .filter((p) => alreadyTrading(p) && p.mcap_usd && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number) || (a.slug < b.slug ? -1 : 1))
    .slice(0, 36)
    .map((p) => ({
      name: p.name,
      symbol: p.symbol ?? '',
      category: p.category ?? 'Other',
      chain: p.chains[0] ?? '',
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      ratio: round((p.mcap_usd as number) / p.tvl_usd, 4),
    }));
  return {
    rows,
    benchmarks,
    globalMedian: multiples.globalMedian,
    benchmarkCount: multiples.benchmarkCount,
  };
}
