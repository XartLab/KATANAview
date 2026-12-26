// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import type { EngineOrderRejectRecord } from '@katanaview/market/wire/engine-orders'
import { t } from '@lingui/core/macro'
import { symbolRef } from '../kit/engine-symbol'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { engineUsed, rulerOf, type DrawdownRuler, type RulerBlind, type RulerLine } from './risk/drawdown-ruler'
import { effectiveState, type InstanceRow } from './run-center-model'
import { durationText } from './timeline/timeline-model'

// 盯着：实例列表里要人处理的排最前，同类按离停手线的远近排。只用引擎和服务给的数
//（状态、数据源有没有回、回撤线与眼下回撤），离线的距离由 drawdown-ruler 算，这里不重算盈亏。

/** 越小越要先看。 */
const CLASSES = ['limits', 'error', 'silent', 'unknown', 'risk_paused', 'near', 'blind', 'ok'] as const
/** limits：启动时要求的限额没落实，又没停下来；blind：离回撤线多远算不准。 */
export type WatchClass = (typeof CLASSES)[number]
const CLASS_RANK = Object.fromEntries(CLASSES.map((name, index) => [name, index])) as Record<WatchClass, number>

/**
 * 回撤用掉线的八成算「快到线」。待定：暂无实测依据，也不是用户配置；调整前以这个数为准。
 */
const NEAR_LEFT = 0.2
/** 距离按 5% 一格排：刷新时数字小幅抖动不换行，跨过一格才换位。 */
const BUCKETS = 20

export type WatchRow = {
  row: InstanceRow
  ruler: DrawdownRuler
  watch: WatchClass
  /** 没回音的数据源在等什么；没有是 null。 */
  silentFor: string | null
  /** 出错、状态不明、限额没落实：列表冻着时也要告诉人。 */
  urgent: boolean
}

/** 启动时要求的限额没落实，实例还可能下单。引擎报它停住了（暂停、停止、等设置）才不算；出错、状态不明都算没停。 */
export function runsLoose(instance: InstanceRow['instance'], budget: EngineBudgetState | undefined): boolean {
  if (!budget?.limitsMissing?.length) return false
  return !['paused', 'risk_paused', 'stopped', 'needs_setup'].includes(effectiveState(instance, budget))
}

/** 还剩线的几分之几（0 到 1）；没有线、量不出是 null。 */
export function leftShare(ruler: DrawdownRuler): number | null {
  if (ruler.state === 'tripped') return 0
  const { line } = ruler
  if (ruler.state !== 'line' || !line) return null
  const stop = Number(line.stop)
  return stop > 0 ? Math.min(1, Math.max(0, Number(line.remaining) / stop)) : null
}

export function watchRows(
  rows: readonly InstanceRow[],
  snapshot: EngineSnapshot,
  budgets: Readonly<Record<string, EngineBudgetState>>,
  now: number,
): WatchRow[] {
  const decorated = rows.map((row, index) => {
    const { instance } = row
    const state = effectiveState(instance, budgets[instance.id])
    const ruler = rulerOf(snapshot, instance, budgets[instance.id], now)
    const feed = snapshot.strategies
      .filter((strategy) => strategy.strategyId === instance.id)
      .flatMap((strategy) => strategy.dataFeeds ?? [])
      .find((item) => !item.ok)
    // 算不准的不按旧数排远近；数已经到线的（0）照样算。
    const left = leftShare(ruler)
    const share = ruler.blind.length > 0 && left !== 0 ? null : left
    const loose = runsLoose(instance, budgets[instance.id])
    const silentFor = feed && state !== 'stopped' ? feed.waitingFor : null
    const watch: WatchClass = loose
      ? 'limits'
      : state === 'error'
        ? 'error'
        : silentFor !== null
          ? 'silent'
          : state === 'unknown'
            ? 'unknown'
            : state === 'risk_paused' || ruler.state === 'tripped'
              ? 'risk_paused'
              : share !== null && share <= NEAR_LEFT
                ? 'near'
                : ruler.blind.length > 0 && state !== 'stopped'
                  ? 'blind'
                  : 'ok'
    const bucket = share === null ? BUCKETS + 1 : Math.min(BUCKETS, Math.floor(share * BUCKETS))
    const urgent = loose || state === 'error' || state === 'unknown'
    return { row, ruler, watch, silentFor, urgent, bucket, index }
  })
  return decorated
    .sort((a, b) => CLASS_RANK[a.watch] - CLASS_RANK[b.watch] || a.bucket - b.bucket || a.index - b.index)
    .map(({ row, ruler, watch, silentFor, urgent }) => ({ row, ruler, watch, silentFor, urgent }))
}

/** 行按最新的先后排；人正指着列表时保持上次的先后，新来的接在后面，没了的去掉，免得按钮在手下换了位置。 */
export function keepOrder<Row>(
  rows: readonly Row[],
  idOf: (row: Row) => string,
  held: readonly string[] | null,
): Row[] {
  if (!held) return [...rows]
  const at = new Map(held.map((id, index) => [id, index]))
  const place = (row: Row) => at.get(idOf(row)) ?? held.length
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => place(a.row) - place(b.row) || a.index - b.index)
    .map(({ row }) => row)
}

/** 列表冻着时：冻住以后才变成要处理、照最新的排会往前挪的有几个。 */
export function heldBack(
  latest: readonly WatchRow[],
  held: { order: readonly string[]; urgent: ReadonlySet<string> } | null,
): number {
  if (!held) return 0
  const idOf = (item: WatchRow) => item.row.instance.id
  const shown = keepOrder(latest, idOf, held.order)
  return latest.filter((item, at) => item.urgent && !held.urgent.has(idOf(item)) && at < shown.indexOf(item)).length
}

export const lineMoney = (value: string) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })

/** 线用掉了百分之几；没碰线时最多写 99.9%，不四舍五入成碰了。 */
export function usedPct(line: Pick<RulerLine, 'stop' | 'used'>): number {
  const share = (Number(line.used) / Number(line.stop)) * 100
  return share >= 100 ? 100 : Math.max(0, Math.floor(share * 10) / 10)
}

/** 一行里关于停手的那一个结论：最先会让它停手的那条线。两条线分开的数在 drawdownLines。 */
export type StopGap = {
  /** 还差多少，或者为什么说不出。 */
  text: string
  /** 已用百分之几；没有能量的线是 null。 */
  usedPct: number | null
  /** 碰线、快到线。 */
  hot: boolean
}

/** currency 是回撤线没带币种时的计价币。 */
export function stopGap(ruler: DrawdownRuler, currency: string | null): StopGap {
  const known = (text: string) => ({ text, usedPct: null, hot: false })
  const [cause] = ruler.blind
  const hit = (text: string) => ({ text, usedPct: 100, hot: true })
  // 引擎报它停住了的，不说它还可能下单。
  // 只有服务看着的状态（在交易的）才说还可能下单；下不了单的（等设置、出错、已停）只写已碰线。
  const reached = () =>
    hit(ruler.halted ? t`已碰回撤线，已暂停` : ruler.watched ? t`已碰回撤线，还没停下，仍可能下单` : t`已碰回撤线`)
  const unsure = () => ({ text: t`余量算不准：${cause ? blindText(cause) : t`回撤没有数`}`, usedPct: null, hot: true })
  switch (ruler.state) {
    case 'tripped':
      if (ruler.trippedBy === 'engine') return hit(t`已碰回撤线，只许减仓`)
      return reached()
    case 'unknown':
      return unsure()
    case 'no-line':
      return known(t`没设回撤线`)
    case 'not-given':
      return known(t`没设回撤线，引擎也没报它自己的`)
    case 'line': {
      const line = ruler.line!
      // 数已经到线、停手的回报还没来：不写「还差 0」，照引擎眼下报的状态说。
      if (Number(line.remaining) <= 0) return reached()
      if (cause) return unsure()
      const left = lineMoney(line.remaining)
      const unit = line.currency ?? currency
      return {
        text: unit ? t`还差 ${left} ${unit}` : t`还差 ${left}`,
        usedPct: usedPct(line),
        hot: (leftShare(ruler) ?? 1) <= NEAR_LEFT,
      }
    }
  }
}

/** 为什么算不准，一样一句。 */
export function blindText(blind: RulerBlind): string {
  switch (blind.kind) {
    case 'account':
      return t`等引擎报账户`
    case 'archive':
      return t`本机的额度档案读不出来`
    case 'stale': {
      const age = durationText(blind.age)
      return t`价格 ${age}没更新`
    }
    case 'unpriced': {
      const names = blind.symbols.map(instrumentCode).join(' / ')
      return t`${names} 没有价格`
    }
    case 'untimed': {
      const names = blind.symbols.map(instrumentCode).join(' / ')
      return t`不知道 ${names} 的价是几点的`
    }
    case 'line': {
      const owner = lineOwner(blind.by)
      return blind.why ? t`${owner}算不出，${blind.why}` : t`${owner}用了多少没有数`
    }
  }
}
export const blindTexts = (ruler: DrawdownRuler): string => ruler.blind.map(blindText).join(t`；`)

/** 整句，给悬停和读屏：「离停手还差 195 USDT，已用 2.5%」。 */
export function stopGapText(ruler: DrawdownRuler, currency: string | null): string {
  const { text, usedPct } = stopGap(ruler, currency)
  if (usedPct === null && ruler.blind.length > 1) return t`余量算不准：${blindTexts(ruler)}`
  // 100 只在碰线时出现，那句话自己是整句。
  return usedPct !== null && usedPct < 100 ? t`离停手${text}，已用 ${usedPct}%` : text
}

/** 谁在守这条线。 */
export const lineOwner = (by: RulerLine['by']): string => (by === 'engine' ? t`引擎的回撤线` : t`本机服务的回撤线`)
/** 碰了这条线会怎样。 */
export const lineEffect = (by: RulerLine['by']): string => (by === 'engine' ? t`碰了只许减仓` : t`碰了暂停实例`)

export type OwnedLine = {
  by: RulerLine['by']
  text: string
  /** 有没有这条线；没有就不写碰了会怎样。 */
  set: boolean
}

/** 两条线各自的情况：引擎自己守的，和本机服务守的（行上的「回撤线」按钮设的就是后一条）。 */
export function drawdownLines(
  instance: InstanceRow['instance'],
  budget: EngineBudgetState | undefined,
  currency: string | null,
): OwnedLine[] {
  const measured = (stop: string, used: string, unit: string | null) => {
    const [spent, line, pct] = [lineMoney(used), `${lineMoney(stop)}${unit ? ` ${unit}` : ''}`, usedPct({ stop, used })]
    return t`已用 ${spent} / ${line}（${pct}%）`
  }
  const { drawdown } = instance
  const used = drawdown && engineUsed(drawdown)
  const engine: OwnedLine =
    drawdown === undefined
      ? { by: 'engine', text: t`引擎没报`, set: false }
      : !drawdown || (drawdown.stop === null && !drawdown.reason)
        ? { by: 'engine', text: t`没设`, set: false }
        : drawdown.stop === null || used == null
          ? { by: 'engine', text: drawdown.reason ?? t`算不出`, set: true }
          : {
              by: 'engine',
              text: measured(drawdown.stop, used, drawdown.currency ?? currency),
              set: true,
            }
  const panel: OwnedLine = budget?.unknown
    ? { by: 'panel', text: blindText({ kind: budget.unknown }), set: false }
    : !budget?.budget
      ? { by: 'panel', text: t`没设`, set: false }
      : budget.drawdown === null
        ? {
            by: 'panel',
            text: t`设在 ${lineMoney(budget.budget.drawdownStop)}，眼下算不出用了多少`,
            set: true,
          }
        : { by: 'panel', text: measured(budget.budget.drawdownStop, budget.drawdown, currency), set: true }
  return [engine, panel]
}

/** 悬停一次拒单时让图对准的点：拒单发生的那一刻（落在包含它的 K 线）、品种（换成图表认的写法）和价位；记录没带的就是 null，不猜。 */
export function rejectPoint(reject: EngineOrderRejectRecord): {
  time: number
  symbol: string | null
  price: number | null
} {
  const price = reject.price === undefined ? NaN : Number(reject.price)
  return {
    time: reject.at,
    symbol: reject.instrumentId ? symbolRef(reject.instrumentId) : null,
    price: Number.isFinite(price) ? price : null,
  }
}
