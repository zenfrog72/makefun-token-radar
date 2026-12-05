// model.ts — the two fitted models behind the board, and the tests that decide what enters them.
//
// Value if a token launches: ln(cap) on ln(TVL), plus a kinship term — a protocol whose name-stem
// family already trades at this scale prices higher (see snapshot.ts stemFacts). Launch odds: a
// logistic fit on peers at least a year old, from age, stem kinship (a sibling records a token, a
// sibling is still pre-token) and the family's token rate. Implied value = value-if × odds.
//
// Every candidate term faces the same dual test: it must lower the held-out miss twice —
// leave-one-out (exact, via the hat matrix) and walk-forward (earlier-listed tokens price
// later-listed ones, three expanding origins). Terms that fail are printed in the ladder and left
// out of the figure. The comp set is the snapshot's usable caps (usableCap in snapshot.ts): a cap
// of at least $1M, a cap/TVL ratio inside [0.01, 100], a listing date. Coefficients are rounded
// to six decimals before scoring, so the dashboard's browser recompute matches this program byte
// for byte; the seal on the page is that check, run live.

import { ageDays, familyOf, isPreToken, stemFacts, usableCap, type Snapshot, type SnapshotProtocol, type StemFacts } from './snapshot.ts';
import { brier, fitLinear, fitLogistic, median, missFactor, quantile, rng, roundTo } from './stats.ts';

const DAY_YEAR = 365.25;

/** The 7-day change as a winsorised fraction; missing reads as no change. */
export function growthF(change7d: number | null): number {
  const p = change7d === null || !Number.isFinite(change7d) ? 0 : Math.min(120, Math.max(-60, change7d));
  return p / 100;
}

function logit(p: number): number {
  const c = Math.min(0.999, Math.max(0.001, p));
  return Math.log(c / (1 - c));
}

/** One priced comp: a protocol with a usable cap, with everything the fits read off it. */
export interface Comp {
  p: SnapshotProtocol;
  lnTvl: number;
  lnCap: number;
  ageYears: number;
  growth: number;
  chainsLn: number;
  family: string;
  kinship: number;
}

/** The model's comp set: usable caps, oldest listing first (the walk-forward order). */
export function selectComps(snapshot: Snapshot): Comp[] {
  const facts = stemFacts(snapshot.protocols);
  return snapshot.protocols
    .filter((p) => usableCap(p))
    .map((p) => ({
      p,
      lnTvl: Math.log(Math.max(1, p.tvl_usd)),
      lnCap: Math.log(p.mcap_usd!),
      ageYears: (ageDays(snapshot.as_of, p.listed_at) ?? 0) / DAY_YEAR,
      growth: growthF(p.change_7d),
      chainsLn: Math.log(Math.max(1, p.chains.length)),
      family: familyOf(p.category),
      kinship: facts.get(p.slug)!.kinship ? 1 : 0,
    }))
    .sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : a.p.listed_at! > b.p.listed_at! ? 1 : a.p.slug < b.p.slug ? -1 : 1));
}

export interface ValueLadderRow {
  term: string;
  loo: number;
  wf: number;
  verdict: 'kept' | 'tested, not kept';
}

export interface ValueModel {
  intercept: number;
  lnTvl: number;
  kinship: number;
  /** Bootstrap standard errors (200 seeded refits), in log units. */
  se: { intercept: number; lnTvl: number; kinship: number };
  /** The kinship multiplier across bootstrap refits: median, 5th–95th percentile, share above 1. */
  kinshipBoot: { median: number; p5: number; p95: number; sharePositive: number };
  flatMultiple: number;
  multipleAt100m: number;
  compsUsed: number;
  looMiss: number;
  wfMiss: number;
  flatLooMiss: number;
  flatWfMiss: number;
  residQ: { q10: number; q25: number; q75: number; q90: number };
  honesty: { p2575Loo: number; p1090Loo: number; p2575Wf: number; p1090Wf: number; within3Loo: number; within3Wf: number };
  ladder: ValueLadderRow[];
  kept: string[];
  /** Per comp slug: its cap ÷ the model's leave-one-out figure for it (the peers table's last column). */
  compLooRatio: Map<string, number>;
}

export interface OddsLadderRow {
  term: string;
  tenfold: number;
  wf: number;
  tenfoldCalled: number;
  wfCalled: number;
  verdict: 'kept' | 'tested, not kept';
}

export interface OddsModel {
  /** [intercept, age, kinTok, kinPre, family logit], rounded to 6dp for the browser. */
  beta: number[];
  baseRate: number;
  peers: number;
  familyRate: Record<string, number>;
  aMaxYears: number;
  brierTenfold: number;
  brierWf: number;
  baseBrierWf: number;
  ladder: OddsLadderRow[];
  kept: string[];
}

export interface FittedModels {
  value: ValueModel;
  odds: OddsModel;
  medianAgeYears: number;
  facts: Map<string, StemFacts>;
}

// ---------- value model ----------

interface ValueDesign {
  X: number[][];
  penalty: number[];
}

/** The dummy-column universe of a comp set: fixed once so train, test and bootstrap columns align. */
interface Universe {
  families: string[];
  categories: string[];
  catGrowthMedian: Map<string, number>;
}

function universeOf(comps: Comp[]): Universe {
  const families = [...new Set(comps.map((c) => c.family))].sort();
  const categories = [...new Set(comps.map((c) => c.p.category ?? ''))].sort();
  const catGrowthMedian = new Map<string, number>();
  for (const cat of categories) {
    catGrowthMedian.set(cat, median(comps.filter((c) => (c.p.category ?? '') === cat).map((c) => c.growth)));
  }
  return { families, categories, catGrowthMedian };
}

/** Design matrix for a set of value terms over the comps. Group terms add a ridge-penalised dummy block. */
function valueDesign(comps: Comp[], terms: Set<string>, universe: Universe): ValueDesign {
  const { families, categories, catGrowthMedian } = universe;
  const X = comps.map((c, i) => {
    const row = [1, c.lnTvl];
    if (terms.has('family')) for (const f of families) row.push(c.family === f ? 1 : 0);
    if (terms.has('category')) for (const cat of categories) row.push((c.p.category ?? '') === cat ? 1 : 0);
    if (terms.has('kinship')) row.push(c.kinship);
    if (terms.has('growth')) row.push(c.growth - (catGrowthMedian.get(c.p.category ?? '') ?? 0));
    if (terms.has('age')) row.push(c.ageYears);
    if (terms.has('chains')) row.push(c.chainsLn);
    if (terms.has('control')) row.push(comps[(i + 1) % comps.length]!.lnTvl);
    return row;
  });
  const penalty = [0, 0];
  if (terms.has('family')) for (let j = 0; j < families.length; j++) penalty.push(16);
  if (terms.has('category')) for (let j = 0; j < categories.length; j++) penalty.push(64);
  if (terms.has('kinship')) penalty.push(0);
  if (terms.has('growth')) penalty.push(0);
  if (terms.has('age')) penalty.push(0);
  if (terms.has('chains')) penalty.push(0);
  if (terms.has('control')) penalty.push(0);
  return { X, penalty };
}

/**
 * Walk-forward miss: three expanding origins over the listing-date order — fit the earliest 50%,
 * 65% and 80% in turn, predict the next slice each time, pool every out-of-sample prediction.
 */
function valueWf(comps: Comp[], terms: Set<string>): { miss: number; preds: number[]; actuals: number[]; intervals: { lo: number; hi: number; lo90: number; hi90: number }[] } {
  const n = comps.length;
  const cuts = [Math.floor(n * 0.5), Math.floor(n * 0.65), Math.floor(n * 0.8), n];
  const preds: number[] = [];
  const actuals: number[] = [];
  const intervals: { lo: number; hi: number; lo90: number; hi90: number }[] = [];
  for (let o = 0; o < 3; o++) {
    const train = comps.slice(0, cuts[o]!);
    const test = comps.slice(cuts[o]!, cuts[o + 1]!);
    const universe = universeOf(train);
    const { X, penalty } = valueDesign(train, terms, universe);
    const fit = fitLinear(X, train.map((c) => c.lnCap), penalty);
    const trainResid = train.map((c, i) => c.lnCap - fit.looPredict(i));
    const q10 = quantile(trainResid, 0.1);
    const q25 = quantile(trainResid, 0.25);
    const q75 = quantile(trainResid, 0.75);
    const q90 = quantile(trainResid, 0.9);
    const { X: Xt } = valueDesign(test, terms, universe);
    test.forEach((c, i) => {
      const pr = fit.predict(Xt[i]!);
      preds.push(pr);
      actuals.push(c.lnCap);
      intervals.push({ lo: pr + q25, hi: pr + q75, lo90: pr + q10, hi90: pr + q90 });
    });
  }
  return { miss: missFactor(preds, actuals), preds, actuals, intervals };
}

function valueLoo(comps: Comp[], terms: Set<string>): { miss: number; preds: number[] } {
  const { X, penalty } = valueDesign(comps, terms, universeOf(comps));
  const fit = fitLinear(X, comps.map((c) => c.lnCap), penalty);
  const preds = comps.map((_, i) => fit.looPredict(i));
  return { miss: missFactor(preds, comps.map((c) => c.lnCap)), preds };
}

function flatMisses(comps: Comp[]): { loo: number; wf: number } {
  const mults = comps.map((c) => c.p.mcap_usd! / c.p.tvl_usd);
  const looPreds = comps.map((c, i) => Math.log(Math.max(1, c.p.tvl_usd) * median(mults.filter((_, j) => j !== i))));
  const n = comps.length;
  const cuts = [Math.floor(n * 0.5), Math.floor(n * 0.65), Math.floor(n * 0.8), n];
  const wfPreds: number[] = [];
  const wfActuals: number[] = [];
  for (let o = 0; o < 3; o++) {
    const m = median(mults.slice(0, cuts[o]!));
    for (let i = cuts[o]!; i < cuts[o + 1]!; i++) {
      wfPreds.push(Math.log(Math.max(1, comps[i]!.p.tvl_usd) * m));
      wfActuals.push(comps[i]!.lnCap);
    }
  }
  return { loo: missFactor(looPreds, comps.map((c) => c.lnCap)), wf: missFactor(wfPreds, wfActuals) };
}

const VALUE_CANDIDATES: { key: string; label: string }[] = [
  { key: 'family', label: '+ family effect (ridge 16)' },
  { key: 'category', label: '+ category effect (ridge 64)' },
  { key: 'kinship', label: '+ stem kinship' },
  { key: 'growth', label: '+ 7-day growth vs category median' },
  { key: 'age', label: '+ years listed' },
  { key: 'chains', label: '+ chain count (ln)' },
  { key: 'control', label: '+ control: next comp’s TVL (placebo)' },
];

function fitValue(comps: Comp[]): ValueModel {
  const flat = flatMisses(comps);
  const sizeOnly = new Set<string>();
  const sizeLoo = valueLoo(comps, sizeOnly);
  const sizeWf = valueWf(comps, sizeOnly);
  const ladder: ValueLadderRow[] = [
    { term: 'Flat median multiple (no fit)', loo: flat.loo, wf: flat.wf, verdict: 'tested, not kept' },
    { term: 'Size curve: ln cap on ln TVL', loo: sizeLoo.miss, wf: sizeWf.miss, verdict: 'kept' },
  ];
  const kept = new Set<string>();
  let bestLoo = sizeLoo.miss;
  let bestWf = sizeWf.miss;
  for (const cand of VALUE_CANDIDATES) {
    const trial = new Set([...kept, cand.key]);
    const loo = valueLoo(comps, trial);
    const wf = valueWf(comps, trial);
    const pass = loo.miss < bestLoo && wf.miss < bestWf;
    if (pass) {
      kept.add(cand.key);
      bestLoo = loo.miss;
      bestWf = wf.miss;
    }
    ladder.push({ term: cand.label, loo: loo.miss, wf: wf.miss, verdict: pass ? 'kept' : 'tested, not kept' });
  }

  const universe = universeOf(comps);
  const { X, penalty } = valueDesign(comps, kept, universe);
  const fit = fitLinear(X, comps.map((c) => c.lnCap), penalty);
  const looPreds = comps.map((_, i) => fit.looPredict(i));
  const looResid = comps.map((c, i) => c.lnCap - looPreds[i]!);
  const residQ = { q10: quantile(looResid, 0.1), q25: quantile(looResid, 0.25), q75: quantile(looResid, 0.75), q90: quantile(looResid, 0.9) };
  const wf = valueWf(comps, kept);
  const inBand = (actual: number, lo: number, hi: number) => (actual >= lo && actual <= hi ? 1 : 0);
  const honesty = {
    // Leave-one-out honesty, strict: each comp's interval comes from the other comps' residuals.
    p2575Loo: comps.reduce((s, c, i) => {
      const others = looResid.filter((_, j) => j !== i);
      return s + inBand(c.lnCap, looPreds[i]! + quantile(others, 0.25), looPreds[i]! + quantile(others, 0.75));
    }, 0) / comps.length,
    p1090Loo: comps.reduce((s, c, i) => {
      const others = looResid.filter((_, j) => j !== i);
      return s + inBand(c.lnCap, looPreds[i]! + quantile(others, 0.1), looPreds[i]! + quantile(others, 0.9));
    }, 0) / comps.length,
    p2575Wf: wf.actuals.reduce((s, a, i) => s + inBand(a, wf.intervals[i]!.lo, wf.intervals[i]!.hi), 0) / wf.actuals.length,
    p1090Wf: wf.actuals.reduce((s, a, i) => s + inBand(a, wf.intervals[i]!.lo90, wf.intervals[i]!.hi90), 0) / wf.actuals.length,
    within3Loo: comps.reduce((s, c, i) => s + (Math.abs(c.lnCap - looPreds[i]!) <= Math.log(3) ? 1 : 0), 0) / comps.length,
    within3Wf: wf.actuals.reduce((s, a, i) => s + (Math.abs(a - wf.preds[i]!) <= Math.log(3) ? 1 : 0), 0) / wf.actuals.length,
  };

  // Bootstrap: 200 seeded resamples of the comps, refit the kept design, read the spread.
  const rand = rng(20261114);
  const boots: number[][] = [];
  while (boots.length < 200) {
    const sample = comps.map(() => comps[Math.floor(rand() * comps.length)]!);
    // A resample with no kinship comp cannot price the kinship term; redraw it.
    if (kept.has('kinship') && !sample.some((c) => c.kinship === 1)) continue;
    const d = valueDesign(sample, kept, universe);
    boots.push(fitLinear(d.X, sample.map((c) => c.lnCap), d.penalty).beta);
  }
  const seOf = (j: number) => {
    const xs = boots.map((b) => b[j]!);
    const m = xs.reduce((s, v) => s + v, 0) / xs.length;
    return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / xs.length);
  };
  const kinIdx = 2 + (kept.has('family') ? universe.families.length : 0) + (kept.has('category') ? universe.categories.length : 0);
  const kinMults = boots.map((b) => Math.exp(b[kinIdx]!)).sort((a, b) => a - b);

  const intercept = roundTo(fit.beta[0]!, 6);
  const lnTvl = roundTo(fit.beta[1]!, 6);
  const kinship = roundTo(fit.beta[kinIdx]!, 6);
  const compLooRatio = new Map<string, number>();
  comps.forEach((c, i) => compLooRatio.set(c.p.slug, c.p.mcap_usd! / Math.exp(looPreds[i]!)));

  return {
    intercept,
    lnTvl,
    kinship,
    se: { intercept: seOf(0), lnTvl: seOf(1), kinship: seOf(kinIdx) },
    kinshipBoot: {
      median: quantile(kinMults, 0.5),
      p5: quantile(kinMults, 0.05),
      p95: quantile(kinMults, 0.95),
      sharePositive: boots.filter((b) => b[kinIdx]! > 0).length / boots.length,
    },
    flatMultiple: median(comps.map((c) => c.p.mcap_usd! / c.p.tvl_usd)),
    multipleAt100m: Math.exp(intercept + (lnTvl - 1) * Math.log(1e8)),
    compsUsed: comps.length,
    looMiss: bestLoo,
    wfMiss: bestWf,
    flatLooMiss: flat.loo,
    flatWfMiss: flat.wf,
    residQ,
    honesty,
    ladder,
    kept: [...kept],
    compLooRatio,
  };
}

// ---------- odds model ----------

interface Peer {
  p: SnapshotProtocol;
  y: number;
  ageYears: number;
  lnTvl: number;
  growth: number;
  chainsLn: number;
  family: string;
  kinTok: number;
  kinPre: number;
}

/** Peers: protocols listed at least a year before the snapshot — old enough to have recorded a token. */
function selectPeers(snapshot: Snapshot, facts: Map<string, StemFacts>): Peer[] {
  return snapshot.protocols
    .filter((p) => {
      const d = ageDays(snapshot.as_of, p.listed_at);
      return d !== null && d >= 365;
    })
    .map((p) => {
      const f = facts.get(p.slug)!;
      return {
        p,
        y: isPreToken(p) ? 0 : 1,
        ageYears: ageDays(snapshot.as_of, p.listed_at)! / DAY_YEAR,
        lnTvl: Math.log(Math.max(1, p.tvl_usd)),
        growth: growthF(p.change_7d),
        chainsLn: Math.log(Math.max(1, p.chains.length)),
        family: familyOf(p.category),
        kinTok: f.kinTok ? 1 : 0,
        kinPre: f.kinPre ? 1 : 0,
      };
    })
    .sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : a.p.listed_at! > b.p.listed_at! ? 1 : a.p.slug < b.p.slug ? -1 : 1));
}

/** Family token rates shrunk toward the base rate by 16 pseudo-observations. */
function familyRates(peers: Peer[]): { base: number; rate: Record<string, number> } {
  const base = peers.reduce((s, x) => s + x.y, 0) / peers.length;
  const byFam = new Map<string, { n: number; k: number }>();
  for (const x of peers) {
    const e = byFam.get(x.family) ?? { n: 0, k: 0 };
    e.n++;
    e.k += x.y;
    byFam.set(x.family, e);
  }
  const rate: Record<string, number> = {};
  for (const [f, e] of byFam) rate[f] = (e.k + 16 * base) / (e.n + 16);
  return { base, rate };
}

const ODDS_FEATURES: { key: string; label: string; of: (x: Peer, famLogit: number) => number }[] = [
  { key: 'age', label: '+ years listed', of: (x) => x.ageYears },
  { key: 'kinTok', label: '+ sibling records a token', of: (x) => x.kinTok },
  { key: 'kinPre', label: '+ sibling still pre-token', of: (x) => x.kinPre },
  { key: 'family', label: '+ family rate (shrunk logit)', of: (_x, fl) => fl },
  { key: 'size', label: '+ size (ln TVL)', of: (x) => x.lnTvl },
  { key: 'growth', label: '+ 7-day growth', of: (x) => x.growth },
  { key: 'chains', label: '+ chain count (ln)', of: (x) => x.chainsLn },
];

function oddsDesign(peers: Peer[], terms: Set<string>, rates: { base: number; rate: Record<string, number> }): number[][] {
  return peers.map((x) => {
    const row = [1];
    for (const f of ODDS_FEATURES) if (terms.has(f.key)) row.push(f.of(x, logit(rates.rate[x.family] ?? rates.base)));
    return row;
  });
}

function oddsScores(peers: Peer[], terms: Set<string>): { tenfold: number; wf: number; tenfoldCalled: number; wfCalled: number } {
  const called = (ps: number[], ys: number[]) => ps.reduce((s, p, i) => s + ((p > 0.5 ? 1 : 0) === ys[i] ? 1 : 0), 0) / ys.length;
  // Ten-fold: slug-ordered folds, family rates refit inside each training fold.
  const bySlug = [...peers].sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
  const tfP: number[] = [];
  const tfY: number[] = [];
  for (let fold = 0; fold < 10; fold++) {
    const train = bySlug.filter((_, i) => i % 10 !== fold);
    const test = bySlug.filter((_, i) => i % 10 === fold);
    const rates = familyRates(train);
    const fit = fitLogistic(oddsDesign(train, terms, rates), train.map((x) => x.y));
    const Xt = oddsDesign(test, terms, rates);
    test.forEach((x, i) => {
      tfP.push(fit.predictP(Xt[i]!));
      tfY.push(x.y);
    });
  }
  // Walk-forward: three expanding origins by listing date, each predicting the next slice.
  const n = peers.length;
  const cuts = [Math.floor(n * 0.5), Math.floor(n * 0.65), Math.floor(n * 0.8), n];
  const wfP: number[] = [];
  const wfY: number[] = [];
  for (let o = 0; o < 3; o++) {
    const train = peers.slice(0, cuts[o]!);
    const test = peers.slice(cuts[o]!, cuts[o + 1]!);
    const rates = familyRates(train);
    const fit = fitLogistic(oddsDesign(train, terms, rates), train.map((x) => x.y));
    const Xt = oddsDesign(test, terms, rates);
    test.forEach((x, i) => {
      wfP.push(fit.predictP(Xt[i]!));
      wfY.push(x.y);
    });
  }
  return { tenfold: brier(tfP, tfY), wf: brier(wfP, wfY), tenfoldCalled: called(tfP, tfY), wfCalled: called(wfP, wfY) };
}

function fitOdds(peers: Peer[]): OddsModel {
  const baseTerms = new Set<string>();
  const base = oddsScores(peers, baseTerms);
  const ladder: OddsLadderRow[] = [{ term: 'Base rate only', ...base, verdict: 'tested, not kept' }];
  const kept = new Set<string>();
  let bestTf = base.tenfold;
  let bestWf = base.wf;
  for (const cand of ODDS_FEATURES) {
    const trial = new Set([...kept, cand.key]);
    const s = oddsScores(peers, trial);
    const pass = s.tenfold < bestTf && s.wf < bestWf;
    if (pass) {
      kept.add(cand.key);
      bestTf = s.tenfold;
      bestWf = s.wf;
    }
    ladder.push({ term: cand.label, ...s, verdict: pass ? 'kept' : 'tested, not kept' });
  }
  const rates = familyRates(peers);
  const fit = fitLogistic(oddsDesign(peers, kept, rates), peers.map((x) => x.y));
  // Ship beta in the fixed feature order [intercept, age, kinTok, kinPre, family]; dropped terms are 0.
  const order = ['age', 'kinTok', 'kinPre', 'family'];
  const beta = [roundTo(fit.beta[0]!, 6)];
  let j = 1;
  for (const key of order) beta.push(kept.has(key) ? roundTo(fit.beta[j++]!, 6) : 0);
  const familyRate: Record<string, number> = {};
  for (const [f, r] of Object.entries(rates.rate)) familyRate[f] = roundTo(r, 6);
  return {
    beta,
    baseRate: roundTo(rates.base, 6),
    peers: peers.length,
    familyRate,
    // Rounded to the precision the dashboard ships, so its recompute lands on the same odds.
    aMaxYears: roundTo(Math.max(...peers.map((x) => x.ageYears)), 4),
    brierTenfold: bestTf,
    brierWf: bestWf,
    baseBrierWf: base.wf,
    ladder,
    kept: [...kept],
  };
}

// ---------- scoring ----------

export interface ScoredRow {
  p: SnapshotProtocol;
  ageDays: number | null;
  ageYears: number;
  valueIf: number;
  odds: number;
  implied: number;
  p25: number;
  p75: number;
  p10: number;
  p90: number;
  rankLo: number;
  rankHi: number;
}

/** P(records a token by `ageYears`) for a protocol with these features, under the shipped beta. */
export function probByAge(odds: OddsModel, family: string, kinTok: number, kinPre: number, ageYears: number): number {
  const fam = odds.familyRate[family] ?? odds.baseRate;
  const z = odds.beta[0]! + odds.beta[1]! * ageYears + odds.beta[2]! * kinTok + odds.beta[3]! * kinPre + odds.beta[4]! * logit(fam);
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

/** Token odds: the chance it records a token between its current age and the oldest cohort's age. */
export function tokenOdds(odds: OddsModel, family: string, kinTok: number, kinPre: number, ageYears: number): number {
  const byNow = probByAge(odds, family, kinTok, kinPre, ageYears);
  const byMax = probByAge(odds, family, kinTok, kinPre, odds.aMaxYears);
  const raw = (byMax - byNow) / Math.max(1e-9, 1 - byNow);
  return Math.min(0.98, Math.max(0.02, raw));
}

/** Value if a token launches, from the shipped (rounded) coefficients. */
export function valueIfOf(value: ValueModel, tvlUsd: number, kinship: number): number {
  return Math.exp(value.intercept + value.lnTvl * Math.log(Math.max(1, tvlUsd)) + value.kinship * kinship);
}

/** Fit both models on the snapshot. */
export function fitModels(snapshot: Snapshot): FittedModels {
  const facts = stemFacts(snapshot.protocols);
  const comps = selectComps(snapshot);
  const peers = selectPeers(snapshot, facts);
  return {
    value: fitValue(comps),
    odds: fitOdds(peers),
    medianAgeYears: roundTo(median(peers.map((x) => x.ageYears)), 4),
    facts,
  };
}

/** Score the ranked protocols: value-if, odds, implied value, ranges, bootstrap rank ranges. */
export function scoreBoard(snapshot: Snapshot, models: FittedModels, ranked: SnapshotProtocol[]): ScoredRow[] {
  const { value, odds, facts } = models;
  const base = ranked.map((p) => {
    const d = ageDays(snapshot.as_of, p.listed_at);
    // Rounded to the shipped precision: the dashboard recomputes odds from this exact figure.
    const ageYears = d === null ? models.medianAgeYears : roundTo(d / DAY_YEAR, 4);
    const f = facts.get(p.slug)!;
    const valueIf = valueIfOf(value, p.tvl_usd, f.kinship ? 1 : 0);
    const o = tokenOdds(odds, familyOf(p.category), f.kinTok ? 1 : 0, f.kinPre ? 1 : 0, ageYears);
    return { p, ageDays: d, ageYears, valueIf, odds: o, implied: Math.max(1, Math.round(valueIf * o)) };
  });
  const order = [...base].sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  // Rank ranges: 200 seeded bootstrap refits of the value model; odds held at the fitted figure.
  const comps = selectComps(snapshot);
  const kept = new Set(value.kept);
  const universe = universeOf(comps);
  const kinIdx = 2 + (kept.has('family') ? universe.families.length : 0) + (kept.has('category') ? universe.categories.length : 0);
  const rand = rng(20261114);
  const ranksBySlug = new Map<string, number[]>(base.map((r) => [r.p.slug, []]));
  let done = 0;
  while (done < 200) {
    const sample = comps.map(() => comps[Math.floor(rand() * comps.length)]!);
    if (kept.has('kinship') && !sample.some((c) => c.kinship === 1)) continue;
    done++;
    const d = valueDesign(sample, kept, universe);
    const fit = fitLinear(d.X, sample.map((c) => c.lnCap), d.penalty);
    const b0 = fit.beta[0]!;
    const b1 = fit.beta[1]!;
    const bk = fit.beta[kinIdx]!;
    const scored = base.map((r) => ({
      slug: r.p.slug,
      implied: Math.exp(b0 + b1 * Math.log(Math.max(1, r.p.tvl_usd)) + bk * (facts.get(r.p.slug)!.kinship ? 1 : 0)) * r.odds,
    }));
    scored.sort((a, b2) => b2.implied - a.implied || (a.slug < b2.slug ? -1 : 1));
    scored.forEach((s, i) => ranksBySlug.get(s.slug)!.push(i + 1));
  }

  return order.map((r) => {
    const ranks = [...ranksBySlug.get(r.p.slug)!].sort((a, b) => a - b);
    return {
      p: r.p,
      ageDays: r.ageDays,
      ageYears: r.ageYears,
      valueIf: r.valueIf,
      odds: r.odds,
      implied: r.implied,
      p25: Math.max(1, Math.round(r.implied * Math.exp(value.residQ.q25))),
      p75: Math.max(1, Math.round(r.implied * Math.exp(value.residQ.q75))),
      p10: Math.max(1, Math.round(r.implied * Math.exp(value.residQ.q10))),
      p90: Math.max(1, Math.round(r.implied * Math.exp(value.residQ.q90))),
      rankLo: Math.max(1, Math.floor(quantile(ranks, 0.05))),
      rankHi: Math.min(base.length, Math.ceil(quantile(ranks, 0.95))),
    };
  });
}
