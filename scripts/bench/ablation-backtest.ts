// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findBreakEven, runBacktest, runSplit } from '../../packages/execution/src/backtest-run.ts'
import type { FundingRow } from '../../packages/execution/src/funding.ts'
import type {
  StrategyBar,
  StrategyIntentInput,
  StrategyResult,
  StrategySettings,
} from '../../packages/execution/src/strategy-sim.ts'

export type RawBar = StrategyBar & { volCcy: number }
export type BookLevel = { side: 'bid' | 'ask'; level: number; price: number; contracts: number }

export type AblationArmSummary = {
  arm: string
  description: string
  finalEquity: number
  totalReturnPct: number
  equityDeltaUsdt: number
  returnDeltaPctPts: number
  maxDrawdownPct: number
  sharpeAnnualized: number
  tradesCount: number
  closedTradesCount: number
  winRatePct: number
  totalFeesUsdt: number
  totalSlippageUsdt: number
  totalDepthCostUsdt: number
  totalFundingUsdt: number
  fundingStatus: string
  ruinedBar: number | null
}

export type BacktestAblationReport = {
  dataset: {
    source: string
    instId: string
    interval: string
    barCount: number
    fundingCount: number
    bookLevelsPerSide: number
    startUtc: string
    endUtc: string
    buyAndHoldReturnPct: number
    medianBarVolumeUsdt: number
  }
  strategy: {
    name: string
    fastPeriod: number
    slowPeriod: number
    initialCapitalUsdt: number
    qtyType: string
    qtyValue: number
    commissionPercent: number
    slippageTicks: number
    tickSize: string
    qtyStep: string
  }
  breakEven: {
    zeroCostNetUsdt: number
    fundingUsdt: number | null
    breakEvenCommissionPct: number | null
    exact: boolean
  }
  arms: AblationArmSummary[]
  robustness: {
    parameterPerturbation: {
      fastGrid: number[]
      slowGrid: number[]
      totalCells: number
      positiveCells: number
      positiveRatioPct: number
      meanReturnPct: number
      medianReturnPct: number
      minReturnPct: number
      maxReturnPct: number
      stdReturnPct: number
      baselineReturnPct: number
      baselineRank: number
      cells: {
        fast: number
        slow: number
        totalReturnPct: number
        sharpeAnnualized: number
        maxDrawdownPct: number
        tradesCount: number
      }[]
    }
    rollingWalkForward: {
      trainBars: number
      testBars: number
      stepBars: number
      foldCount: number
      positiveOosFolds: number
      meanIsReturnPct: number
      meanOosReturnPct: number
      stitchedOosReturnPct: number
      stitchedOosMaxDrawdownPct: number
      stitchedOosSharpe: number
      isToOosRetentionRatio: number | null
      folds: {
        fold: number
        trainStartUtc: string
        testStartUtc: string
        testEndUtc: string
        selectedFast: number
        selectedSlow: number
        isReturnPct: number
        oosReturnPct: number
        isSharpe: number
        oosSharpe: number
        oosTrades: number
        splitVerificationMatch: boolean
      }[]
    }
    monteCarloShuffle: {
      seed: number
      trials: number
      closedTradesCount: number
      observedReturnPct: number
      observedMaxDrawdownPct: number
      shuffleMaxDdP5Pct: number
      shuffleMaxDdP50Pct: number
      shuffleMaxDdP95Pct: number
      shuffleMaxDdP99Pct: number
      shuffleMaxDdMaxPct: number
      probDdOver15Pct: number
      probDdOver25Pct: number
      probDdOver35Pct: number
      bootstrapFinalReturnP5Pct: number
      bootstrapFinalReturnP50Pct: number
      bootstrapFinalReturnP95Pct: number
      bootstrapProbLossPct: number
    }
  }
}

const HERE = dirname(fileURLToPath(import.meta.url))
const DATA_DIR = join(HERE, 'ablation-data')
const CONTRACT_VAL_BTC = 0.01
const INITIAL_CAPITAL = 500_000
const QTY_VALUE = 95
const BASE_COMMISSION_PCT = 0.05
const BASE_SLIPPAGE_TICKS = 20
const TICK_SIZE = '0.1'
const QTY_STEP = '0.01'
const FAST_BASE = 10
const SLOW_BASE = 30
const FUNDING_GAP_MS = 9 * 3_600_000

function loadCsv(path: string): string[][] {
  return readFileSync(path, 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .filter(Boolean)
    .map((line) => line.split(','))
}

function loadDataset() {
  const bars: RawBar[] = loadCsv(join(DATA_DIR, 'btcusdt-swap-1h-bars.csv')).map((cols) => ({
    time: Number(cols[0]),
    open: Number(cols[1]),
    high: Number(cols[2]),
    low: Number(cols[3]),
    close: Number(cols[4]),
    volume: Number(cols[6]),
    volCcy: Number(cols[6]),
  }))
  const funding: FundingRow[] = loadCsv(join(DATA_DIR, 'btcusdt-swap-1h-funding.csv')).map((cols) => ({
    time: Number(cols[0]),
    rate: Number(cols[1]) * 100,
  }))
  const book: BookLevel[] = loadCsv(join(DATA_DIR, 'btcusdt-swap-1h-book.csv')).map((cols) => ({
    side: cols[0] === 'bid' ? 'bid' : 'ask',
    level: Number(cols[1]),
    price: Number(cols[2]),
    contracts: Number(cols[3]),
  }))
  const vols = bars.map((bar) => bar.volCcy * bar.close).sort((a, b) => a - b)
  const medianBarVolumeUsdt = vols[Math.floor(vols.length / 2)] ?? 1
  return { bars, funding, book, medianBarVolumeUsdt }
}

function computeEma(values: readonly number[], period: number): number[] {
  const k = 2 / (period + 1)
  const out = new Array<number>(values.length)
  out[0] = values[0] ?? 0
  for (let i = 1; i < values.length; i++) out[i] = (values[i] ?? 0) * k + out[i - 1]! * (1 - k)
  return out
}

export function buildEmaIntents(bars: readonly StrategyBar[], fast: number, slow: number): StrategyIntentInput[] {
  const closes = bars.map((bar) => bar.close)
  const ef = computeEma(closes, fast)
  const es = computeEma(closes, slow)
  const intents: StrategyIntentInput[] = []
  let position: -1 | 0 | 1 = 0
  for (let i = slow; i < bars.length - 1; i++) {
    const want: 1 | -1 = ef[i]! > es[i]! ? 1 : -1
    if (want !== position) {
      intents.push({ bar: i, kind: 'entry', signal: i, direction: want, qty: null })
      position = want
    }
  }
  return intents
}

export function depthImpactRate(
  side: 'buy' | 'sell',
  qtyBtc: number,
  barVolumeUsdt: number,
  medianBarVolumeUsdt: number,
  levels: readonly BookLevel[],
): number {
  const sideLevels = levels.filter((lvl) => lvl.side === (side === 'buy' ? 'ask' : 'bid'))
  if (sideLevels.length === 0 || qtyBtc <= 0) return 0
  const topPrice = sideLevels[0]!.price
  const scale = Math.max(0.2, Math.min(3.0, barVolumeUsdt / Math.max(1, medianBarVolumeUsdt)))
  let remaining = qtyBtc
  let weightedOffset = 0
  let totalDepthBtc = 0
  let maxRelOffset = 0
  for (const lvl of sideLevels) {
    const availBtc = lvl.contracts * CONTRACT_VAL_BTC * scale
    const relOffset = Math.abs(lvl.price - topPrice) / topPrice
    maxRelOffset = Math.max(maxRelOffset, relOffset)
    totalDepthBtc += availBtc
    const take = Math.min(remaining, availBtc)
    if (take > 0) {
      weightedOffset += take * relOffset
      remaining -= take
    }
    if (remaining <= 1e-12) break
  }
  if (remaining > 1e-12) {
    const stepRel = Math.max(maxRelOffset, 0.0005)
    const excessRatio = remaining / Math.max(totalDepthBtc, 0.1)
    const tailRel = maxRelOffset + 0.5 * excessRatio * stepRel
    weightedOffset += remaining * tailRel
  }
  return weightedOffset / qtyBtc
}

function maxDrawdownPct(equity: readonly number[]): number {
  let peak = equity[0] ?? INITIAL_CAPITAL
  let worst = 0
  for (const value of equity) {
    if (value > peak) peak = value
    if (peak > 0) {
      const dd = (peak - value) / peak
      if (dd > worst) worst = dd
    }
  }
  return worst * 100
}

function annualizedSharpe(equity: readonly number[], barsPerYear = 8760): number {
  if (equity.length < 3) return 0
  const rets: number[] = []
  for (let i = 1; i < equity.length; i++) {
    const prev = equity[i - 1]!
    if (prev > 0) rets.push((equity[i]! - prev) / prev)
  }
  if (rets.length < 2) return 0
  const mean = rets.reduce((sum, r) => sum + r, 0) / rets.length
  let variance = 0
  for (const r of rets) variance += (r - mean) ** 2
  const sd = Math.sqrt(variance / (rets.length - 1))
  if (sd <= 1e-12) return 0
  return (mean / sd) * Math.sqrt(barsPerYear)
}

type ArmOptions = {
  commissionPercent: number
  slippageTicks: number
  useBookDepth: boolean
  useFunding: boolean
  fillOnClose: boolean
}

function evaluateArm(
  bars: readonly RawBar[],
  funding: readonly FundingRow[],
  book: readonly BookLevel[],
  medianBarVolumeUsdt: number,
  intents: readonly StrategyIntentInput[],
  options: ArmOptions,
) {
  const simBars: StrategyBar[] = options.fillOnClose
    ? bars.map((bar, idx) => {
        const prevClose = idx > 0 ? bars[idx - 1]!.close : bar.open
        return {
          time: bar.time,
          open: prevClose,
          high: Math.max(bar.high, prevClose),
          low: Math.min(bar.low, prevClose),
          close: bar.close,
          volume: options.useBookDepth ? bar.volCcy : 1e9,
        }
      })
    : bars.map((bar) => ({
        time: bar.time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: options.useBookDepth ? bar.volCcy : 1e9,
      }))

  const settings: StrategySettings = {
    initialCapital: INITIAL_CAPITAL,
    commissionPercent: options.commissionPercent,
    slippageTicks: options.slippageTicks,
    tickSize: TICK_SIZE,
    qtyStep: QTY_STEP,
    qtyType: 'percent_of_equity',
    qtyValue: QTY_VALUE,
    ...(options.useFunding ? { funding: { rows: funding, gap: FUNDING_GAP_MS } } : {}),
  }

  const raw: StrategyResult = runBacktest(simBars, intents, settings)
  const depthCostsByBar = new Map<number, number>()
  const depthCostsByTrade = new Map<number, number>()
  let totalDepthCost = 0

  if (options.useBookDepth) {
    for (const fill of raw.fills) {
      const bar = bars[fill.bar]
      const barVolUsdt = bar ? bar.volCcy * bar.close : medianBarVolumeUsdt
      const impact = depthImpactRate(fill.side, fill.qty, barVolUsdt, medianBarVolumeUsdt, book)
      const cost = fill.qty * fill.price * impact
      totalDepthCost += cost
      depthCostsByBar.set(fill.bar, (depthCostsByBar.get(fill.bar) ?? 0) + cost)
      depthCostsByTrade.set(fill.trade, (depthCostsByTrade.get(fill.trade) ?? 0) + cost)
    }
  }

  const equity: number[] = new Array<number>(raw.equity.length)
  let cumDepth = 0
  for (let i = 0; i < raw.equity.length; i++) {
    cumDepth += depthCostsByBar.get(i) ?? 0
    equity[i] = Math.max(0, raw.equity[i]! - cumDepth)
  }

  const totalFunding =
    raw.funding?.kind === 'ok' ? raw.funding.charges.reduce((sum, item) => sum + item.amount, 0) : 0
  const closedTrades = raw.trades.filter((trade) => !trade.open)
  const tradeReturns = closedTrades.map((trade) => {
    const depthCost = depthCostsByTrade.get(trade.id) ?? 0
    const netPnl = trade.pnl - depthCost
    const notional = trade.quantity * trade.entryPrice
    return notional > 0 ? netPnl / notional : 0
  })
  const wins = closedTrades.filter((trade) => trade.pnl - (depthCostsByTrade.get(trade.id) ?? 0) > 0).length
  const finalEquity = equity.at(-1) ?? INITIAL_CAPITAL
  const totalReturnPct = ((finalEquity - INITIAL_CAPITAL) / INITIAL_CAPITAL) * 100

  return {
    raw,
    equity,
    finalEquity,
    totalReturnPct,
    maxDrawdownPct: maxDrawdownPct(equity),
    sharpeAnnualized: annualizedSharpe(equity),
    tradesCount: raw.trades.length,
    closedTradesCount: closedTrades.length,
    winRatePct: closedTrades.length > 0 ? (wins / closedTrades.length) * 100 : 0,
    totalFeesUsdt: raw.costs.commission,
    totalSlippageUsdt: raw.costs.slippage,
    totalDepthCostUsdt: totalDepthCost,
    totalFundingUsdt: totalFunding,
    fundingStatus: raw.funding ? raw.funding.kind : 'off',
    ruinedBar: raw.ruined?.bar ?? null,
    tradeReturns,
  }
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))
  return sorted[idx]!
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function runBacktestAblation(): BacktestAblationReport {
  const { bars, funding, book, medianBarVolumeUsdt } = loadDataset()
  const baseIntents = buildEmaIntents(bars, FAST_BASE, SLOW_BASE)

  const fullOpts: ArmOptions = {
    commissionPercent: BASE_COMMISSION_PCT,
    slippageTicks: BASE_SLIPPAGE_TICKS,
    useBookDepth: true,
    useFunding: true,
    fillOnClose: false,
  }
  const baseline = evaluateArm(bars, funding, book, medianBarVolumeUsdt, baseIntents, fullOpts)

  const armSpecs: { arm: string; description: string; opts: ArmOptions }[] = [
    {
      arm: 'full_realistic',
      description: 'Baseline: fees + slippage + L2 depth + funding + next-bar open',
      opts: fullOpts,
    },
    { arm: 'no_fees', description: 'Remove commission (0%)', opts: { ...fullOpts, commissionPercent: 0 } },
    { arm: 'no_slippage', description: 'Remove fixed slippage (0 ticks)', opts: { ...fullOpts, slippageTicks: 0 } },
    {
      arm: 'no_book_depth',
      description: 'Remove L2 order-book depth impact & volume cap',
      opts: { ...fullOpts, useBookDepth: false },
    },
    {
      arm: 'no_funding',
      description: 'Remove perpetual funding rate settlement',
      opts: { ...fullOpts, useFunding: false },
    },
    {
      arm: 'fill_on_close',
      description: 'Assume same-bar close fill instead of next-bar open',
      opts: { ...fullOpts, fillOnClose: true },
    },
    {
      arm: 'all_naive',
      description: 'Idealized: 0 fees, 0 slippage, infinite depth, 0 funding, close fill',
      opts: { commissionPercent: 0, slippageTicks: 0, useBookDepth: false, useFunding: false, fillOnClose: true },
    },
  ]

  const arms: AblationArmSummary[] = armSpecs.map((spec) => {
    const res =
      spec.arm === 'full_realistic'
        ? baseline
        : evaluateArm(bars, funding, book, medianBarVolumeUsdt, baseIntents, spec.opts)
    return {
      arm: spec.arm,
      description: spec.description,
      finalEquity: round(res.finalEquity, 2),
      totalReturnPct: round(res.totalReturnPct, 3),
      equityDeltaUsdt: round(res.finalEquity - baseline.finalEquity, 2),
      returnDeltaPctPts: round(res.totalReturnPct - baseline.totalReturnPct, 3),
      maxDrawdownPct: round(res.maxDrawdownPct, 3),
      sharpeAnnualized: round(res.sharpeAnnualized, 3),
      tradesCount: res.tradesCount,
      closedTradesCount: res.closedTradesCount,
      winRatePct: round(res.winRatePct, 2),
      totalFeesUsdt: round(res.totalFeesUsdt, 2),
      totalSlippageUsdt: round(res.totalSlippageUsdt, 2),
      totalDepthCostUsdt: round(res.totalDepthCostUsdt, 2),
      totalFundingUsdt: round(res.totalFundingUsdt, 2),
      fundingStatus: res.fundingStatus,
      ruinedBar: res.ruinedBar,
    }
  })

  const be = findBreakEven(bars, baseIntents, {
    initialCapital: INITIAL_CAPITAL,
    commissionPercent: BASE_COMMISSION_PCT,
    slippageTicks: BASE_SLIPPAGE_TICKS,
    tickSize: TICK_SIZE,
    qtyStep: QTY_STEP,
    qtyType: 'percent_of_equity',
    qtyValue: QTY_VALUE,
    funding: { rows: funding, gap: FUNDING_GAP_MS },
  })

  // 1. Parameter perturbation (5x5 grid around EMA(10,30))
  const fastGrid = [6, 8, 10, 12, 14]
  const slowGrid = [20, 25, 30, 35, 40]
  const cells: BacktestAblationReport['robustness']['parameterPerturbation']['cells'] = []
  for (const fast of fastGrid) {
    for (const slow of slowGrid) {
      const intents = buildEmaIntents(bars, fast, slow)
      const res = evaluateArm(bars, funding, book, medianBarVolumeUsdt, intents, fullOpts)
      cells.push({
        fast,
        slow,
        totalReturnPct: round(res.totalReturnPct, 3),
        sharpeAnnualized: round(res.sharpeAnnualized, 3),
        maxDrawdownPct: round(res.maxDrawdownPct, 3),
        tradesCount: res.tradesCount,
      })
    }
  }
  const cellRets = cells.map((cell) => cell.totalReturnPct).sort((a, b) => a - b)
  const meanCellRet = cellRets.reduce((sum, v) => sum + v, 0) / cellRets.length
  const stdCellRet = Math.sqrt(cellRets.reduce((sum, v) => sum + (v - meanCellRet) ** 2, 0) / (cellRets.length - 1))
  const sortedDesc = [...cells].sort((a, b) => b.totalReturnPct - a.totalReturnPct)
  const baselineRank = sortedDesc.findIndex((cell) => cell.fast === FAST_BASE && cell.slow === SLOW_BASE) + 1

  // 2. Rolling walk-forward OOS (5 folds: 30d train -> 14d OOS, stepping 14d)
  const trainBars = 720
  const testBars = 336
  const stepBars = 336
  const folds: BacktestAblationReport['robustness']['rollingWalkForward']['folds'] = []
  const stitchedOosEquity: number[] = [INITIAL_CAPITAL]
  let runningCap = INITIAL_CAPITAL

  for (let start = 0; start + trainBars + testBars <= bars.length; start += stepBars) {
    const trainSlice = bars.slice(start, start + trainBars)
    const testSlice = bars.slice(start + trainBars, start + trainBars + testBars)
    const trainEndMs = trainSlice.at(-1)!.time + 3_600_000
    const testEndMs = testSlice.at(-1)!.time + 3_600_000
    const trainFunding = funding.filter((row) => row.time >= trainSlice[0]!.time && row.time < trainEndMs)
    const testFunding = funding.filter((row) => row.time >= testSlice[0]!.time && row.time < testEndMs)

    let bestFast = FAST_BASE
    let bestSlow = SLOW_BASE
    let bestScore = Number.NEGATIVE_INFINITY
    let bestIsRet = 0
    let bestIsSharpe = 0
    for (const fast of fastGrid) {
      for (const slow of slowGrid) {
        const intents = buildEmaIntents(trainSlice, fast, slow)
        const res = evaluateArm(trainSlice, trainFunding, book, medianBarVolumeUsdt, intents, fullOpts)
        if (res.sharpeAnnualized > bestScore) {
          bestScore = res.sharpeAnnualized
          bestFast = fast
          bestSlow = slow
          bestIsRet = res.totalReturnPct
          bestIsSharpe = res.sharpeAnnualized
        }
      }
    }

    // Verify no look-ahead using KATANAview native runSplit on combined [train + test]
    const combined = bars.slice(start, start + trainBars + testBars)
    const combinedFunding = funding.filter((row) => row.time >= combined[0]!.time && row.time < testEndMs)
    const splitRes = runSplit(
      combined,
      (count) => buildEmaIntents(combined.slice(0, count), bestFast, bestSlow),
      {
        initialCapital: INITIAL_CAPITAL,
        commissionPercent: BASE_COMMISSION_PCT,
        slippageTicks: BASE_SLIPPAGE_TICKS,
        tickSize: TICK_SIZE,
        qtyStep: QTY_STEP,
        qtyType: 'percent_of_equity',
        qtyValue: QTY_VALUE,
        funding: { rows: combinedFunding, gap: FUNDING_GAP_MS },
      },
      trainBars,
    )
    const splitVerificationMatch =
      Math.abs((splitRes.inSample.equity.at(-1) ?? 0) - (splitRes.whole.equity[trainBars - 1] ?? 0)) < 1e-3

    const oosIntents = buildEmaIntents(testSlice, bestFast, bestSlow)
    const oosRes = evaluateArm(testSlice, testFunding, book, medianBarVolumeUsdt, oosIntents, fullOpts)
    for (let i = 1; i < oosRes.equity.length; i++) {
      const prev = oosRes.equity[i - 1]!
      const cur = oosRes.equity[i]!
      if (prev > 0) runningCap *= cur / prev
      stitchedOosEquity.push(runningCap)
    }

    folds.push({
      fold: folds.length + 1,
      trainStartUtc: new Date(trainSlice[0]!.time).toISOString(),
      testStartUtc: new Date(testSlice[0]!.time).toISOString(),
      testEndUtc: new Date(testSlice.at(-1)!.time).toISOString(),
      selectedFast: bestFast,
      selectedSlow: bestSlow,
      isReturnPct: round(bestIsRet, 3),
      oosReturnPct: round(oosRes.totalReturnPct, 3),
      isSharpe: round(bestIsSharpe, 3),
      oosSharpe: round(oosRes.sharpeAnnualized, 3),
      oosTrades: oosRes.tradesCount,
      splitVerificationMatch,
    })
  }

  const meanIsRet = folds.reduce((sum, f) => sum + f.isReturnPct, 0) / Math.max(1, folds.length)
  const meanOosRet = folds.reduce((sum, f) => sum + f.oosReturnPct, 0) / Math.max(1, folds.length)
  const stitchedOosReturnPct = ((runningCap - INITIAL_CAPITAL) / INITIAL_CAPITAL) * 100

  // 3. Monte Carlo trade-order shuffle + bootstrap (10,000 trials, fixed seed)
  const mcSeed = 20270101
  const trials = 10_000
  const rand = mulberry32(mcSeed)
  const tradeRets = baseline.tradeReturns
  const shuffleMaxDds: number[] = new Array<number>(trials)
  const bootstrapFinals: number[] = new Array<number>(trials)

  const evalPath = (seq: readonly number[]) => {
    let eq = 1.0
    let peak = 1.0
    let worstDd = 0
    for (const r of seq) {
      eq *= Math.max(0, 1 + r * (QTY_VALUE / 100))
      if (eq > peak) peak = eq
      const dd = peak > 0 ? (peak - eq) / peak : 1
      if (dd > worstDd) worstDd = dd
    }
    return { finalRetPct: (eq - 1) * 100, maxDdPct: worstDd * 100 }
  }
  const observedPath = evalPath(tradeRets)

  const work = [...tradeRets]
  const boot = new Array<number>(tradeRets.length)
  for (let t = 0; t < trials; t++) {
    for (let i = work.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      const tmp = work[i]!
      work[i] = work[j]!
      work[j] = tmp
    }
    shuffleMaxDds[t] = evalPath(work).maxDdPct

    for (let i = 0; i < tradeRets.length; i++) {
      boot[i] = tradeRets[Math.floor(rand() * tradeRets.length)]!
    }
    bootstrapFinals[t] = evalPath(boot).finalRetPct
  }
  shuffleMaxDds.sort((a, b) => a - b)
  bootstrapFinals.sort((a, b) => a - b)

  const buyAndHold = ((bars.at(-1)!.close - bars[0]!.close) / bars[0]!.close) * 100
  return {
    dataset: {
      source: 'OKX Public API v5 (history-candles, funding-rate-history, books)',
      instId: 'BTC-USDT-SWAP',
      interval: '1H',
      barCount: bars.length,
      fundingCount: funding.length,
      bookLevelsPerSide: book.filter((lvl) => lvl.side === 'bid').length,
      startUtc: new Date(bars[0]!.time).toISOString(),
      endUtc: new Date(bars.at(-1)!.time).toISOString(),
      buyAndHoldReturnPct: round(buyAndHold, 3),
      medianBarVolumeUsdt: round(medianBarVolumeUsdt, 2),
    },
    strategy: {
      name: 'Dual-EMA Crossover Long/Short',
      fastPeriod: FAST_BASE,
      slowPeriod: SLOW_BASE,
      initialCapitalUsdt: INITIAL_CAPITAL,
      qtyType: 'percent_of_equity',
      qtyValue: QTY_VALUE,
      commissionPercent: BASE_COMMISSION_PCT,
      slippageTicks: BASE_SLIPPAGE_TICKS,
      tickSize: TICK_SIZE,
      qtyStep: QTY_STEP,
    },
    breakEven: {
      zeroCostNetUsdt: round(be.net, 2),
      fundingUsdt: be.funding === null ? null : round(be.funding, 2),
      breakEvenCommissionPct: be.commission === null ? null : round(be.commission, 5),
      exact: be.exact,
    },
    arms,
    robustness: {
      parameterPerturbation: {
        fastGrid,
        slowGrid,
        totalCells: cells.length,
        positiveCells: cells.filter((cell) => cell.totalReturnPct > 0).length,
        positiveRatioPct: round((cells.filter((cell) => cell.totalReturnPct > 0).length / cells.length) * 100, 2),
        meanReturnPct: round(meanCellRet, 3),
        medianReturnPct: round(quantile(cellRets, 0.5), 3),
        minReturnPct: round(cellRets[0] ?? 0, 3),
        maxReturnPct: round(cellRets.at(-1) ?? 0, 3),
        stdReturnPct: round(stdCellRet, 3),
        baselineReturnPct: round(baseline.totalReturnPct, 3),
        baselineRank,
        cells,
      },
      rollingWalkForward: {
        trainBars,
        testBars,
        stepBars,
        foldCount: folds.length,
        positiveOosFolds: folds.filter((f) => f.oosReturnPct > 0).length,
        meanIsReturnPct: round(meanIsRet, 3),
        meanOosReturnPct: round(meanOosRet, 3),
        stitchedOosReturnPct: round(stitchedOosReturnPct, 3),
        stitchedOosMaxDrawdownPct: round(maxDrawdownPct(stitchedOosEquity), 3),
        stitchedOosSharpe: round(annualizedSharpe(stitchedOosEquity), 3),
        isToOosRetentionRatio: Math.abs(meanIsRet) > 1e-6 ? round(meanOosRet / meanIsRet, 3) : null,
        folds,
      },
      monteCarloShuffle: {
        seed: mcSeed,
        trials,
        closedTradesCount: tradeRets.length,
        observedReturnPct: round(observedPath.finalRetPct, 3),
        observedMaxDrawdownPct: round(observedPath.maxDdPct, 3),
        shuffleMaxDdP5Pct: round(quantile(shuffleMaxDds, 0.05), 3),
        shuffleMaxDdP50Pct: round(quantile(shuffleMaxDds, 0.5), 3),
        shuffleMaxDdP95Pct: round(quantile(shuffleMaxDds, 0.95), 3),
        shuffleMaxDdP99Pct: round(quantile(shuffleMaxDds, 0.99), 3),
        shuffleMaxDdMaxPct: round(shuffleMaxDds.at(-1) ?? 0, 3),
        probDdOver15Pct: round((shuffleMaxDds.filter((v) => v > 15).length / trials) * 100, 2),
        probDdOver25Pct: round((shuffleMaxDds.filter((v) => v > 25).length / trials) * 100, 2),
        probDdOver35Pct: round((shuffleMaxDds.filter((v) => v > 35).length / trials) * 100, 2),
        bootstrapFinalReturnP5Pct: round(quantile(bootstrapFinals, 0.05), 3),
        bootstrapFinalReturnP50Pct: round(quantile(bootstrapFinals, 0.5), 3),
        bootstrapFinalReturnP95Pct: round(quantile(bootstrapFinals, 0.95), 3),
        bootstrapProbLossPct: round((bootstrapFinals.filter((v) => v < 0).length / trials) * 100, 2),
      },
    },
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  console.log(JSON.stringify(runBacktestAblation(), null, 2))
}
