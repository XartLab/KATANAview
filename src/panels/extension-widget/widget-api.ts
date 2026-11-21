// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, JsonValue, QueryTable } from '@katana/widget-sdk'
import type { HostApi } from '@katana/widget-sdk/host'
import { datasetProvider, sourceFor } from '../../connections/sources'
import { isPanelKind } from '../catalog'
import { askAgent } from '../kit/ask-agent'
import type { PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { mergeParams, parseParams } from './widget-params'

// 宿主给部件的接口的实现（决策记录 0053）：数只来自数据集与平台函数（0011、0030），改面板只经 ctx.dispatch（0003），
// 没有下单、账户、密钥，也不把父页的任何对象交出去。每个方法的参数在 realm 里已经验过（packages/widget-sdk/src/host/realm.ts）。

export type WidgetApiDeps = {
  host: PanelHost
  /** 面板现在的上下文（每次渲染都是新的，读最新的）。 */
  ctx: () => PanelContext
  /** 现在开着的数据源连接与每个数据集选定的来源（个人偏好）。 */
  connections: () => readonly string[]
  choices: () => Readonly<Record<string, string>>
  /** 部件要的高度。 */
  resize: (height: number) => void
  /** 这个部件的名字：问 Agent 的文字在输入框里标「来自扩展 <名字>」。 */
  name: () => string
  /** 测试用：时间源（毫秒）。 */
  now?: () => number
}

/**
 * 部件两次真正换联动品种之间最短隔多久（毫秒）：换品种会让同组的图表重取数据、重画，部件在循环里连换会把整个工作台拖住；
 * 一个人点表格行的节奏远慢于这个。起步值 200，没有实测依据，待定（测量票 #2250）。
 */
export const LINKED_SYMBOL_MIN_GAP_MS = 200

/**
 * 部件能打开的面板：只放行情与分析类的只读展示。下单与账户类（下单票、盘口梯、账户、持仓、委托、成交、日记、风控、再平衡、回放交易……）、
 * Agent 对话与决策队列、收件箱、别的扩展部件一律不给：部件拿不到下单接口，但不能让它代用户把这些面板弹到前台去诱导点击
 * （2026-11-15 独立安全审，决策记录 0053）。白名单，新加的面板默认不在里面。
 */
export const WIDGET_OPENABLE_PANELS: ReadonlySet<string> = new Set([
  'chart',
  'heatmap',
  'smartTape',
  'bidAskTape',
  'allPrices',
  'watchlist',
  'symbolDetails',
  'tickerTape',
  'news',
  'bookDelta',
  'tradesLiquidations',
  'volumeStats',
  'liquidityStats',
  'marketStats',
  'depthChart',
  'analysis',
  'screener',
  'fundamentals',
  'backtest',
  'factorResearch',
  'help',
])

/**
 * 部件能查的数据集：只放行情与分析类的命名空间（数据集编号的第一段）。目前服务里没有给数据集登记「类别」，所以按编号的命名空间白名单；
 * 账户、台账、持仓、委托、对账这类编号（account.*、ledger.*、position.*、order.*、reconcile.*）不在里面，将来新加的命名空间也默认不放行。
 */
export const WIDGET_DATASET_NAMESPACES: ReadonlySet<string> = new Set(['cn', 'crypto', 'macro', 'us', 'sim', 'test'])

/** 数据集的表原样转给部件：只留 JSON（丢掉 undefined），单位是 % 的列不换算，字段说明里写着单位。 */
const toJson = <T>(value: T): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

export function createWidgetApi(deps: WidgetApiDeps): HostApi {
  const now = deps.now ?? Date.now
  let changedAt = Number.NEGATIVE_INFINITY
  return {
    async query(dataset, params, signal) {
      if (!WIDGET_DATASET_NAMESPACES.has(dataset.split('.')[0] ?? '')) throw new Error(`部件不能查数据集 ${dataset}`)
      const provider = datasetProvider(dataset, deps.connections(), deps.choices())
      if (!provider) throw new Error(`没有连接提供数据集 ${dataset}`)
      const table = await provider.query(dataset, params, signal)
      return {
        name: provider.spec.name,
        fields: toJson(provider.spec.fields),
        asOf: table.asOf,
        availableAt: table.availableAt,
        source: toJson(table.source),
        rows: toJson(table.rows) as JsonValue[],
      } satisfies QueryTable
    },
    async call(call, signal) {
      const { symbol, interval, count } = call.args
      const source = sourceFor(symbol, deps.connections())
      if (!source) throw new Error(`没有连接提供 ${symbol} 的行情`)
      const bars = (await source.feed().getBars({ symbol, interval, limit: count, signal })).slice(-count)
      if (call.name === 'closes') return bars.map((bar) => bar.close)
      // 只交 OHLCV 六个字段：K 线上的衍生品维度、价位明细等是内部结构，不进协议（协议里有什么就是对外承诺什么）。
      return bars.map(({ time, open, high, low, close, volume }): Bar => ({ time, open, high, low, close, volume }))
    },
    setLinkedSymbol(symbol) {
      const ctx = deps.ctx()
      // 没进联动组：空操作。部件自己的品种（ctx.instance.symbol）不在这里改，那是用户在格子里选的，不是部件能动的。
      if (ctx.instance.group === null) return { ok: false, reason: 'this widget is not in a link group' }
      // 品种存在与否由 panelAction 的 symbol 动作核对（要有已连接的数据源认得它，长度 1–32），校验在宿主端，不信部件。
      if (ctx.instance.symbol === symbol) return { ok: true }
      if (now() - changedAt < LINKED_SYMBOL_MIN_GAP_MS) return { ok: false, reason: 'changing the symbol too fast' }
      const result = ctx.dispatch({ type: 'symbol', symbol })
      if (!result.ok) return { ok: false, reason: result.message }
      changedAt = now()
      return { ok: true }
    },
    setParams(patch) {
      const ctx = deps.ctx()
      const text = mergeParams(parseParams(ctx.settings.params), patch)
      const result = ctx.dispatch({ type: 'set', key: 'params', value: text })
      if (!result.ok) throw new Error(result.message)
    },
    openPanel(kind) {
      if (!isPanelKind(kind)) throw new Error(`没有这种面板：${String(kind)}`)
      if (!WIDGET_OPENABLE_PANELS.has(kind)) throw new Error(`部件不能打开面板 ${kind}`)
      const result = deps.host.showPanel(kind)
      if (!result.ok) throw new Error(result.message)
    },
    askAgent(text) {
      const ctx = deps.ctx()
      const result = askAgent(deps.host, ctx.openDialog, text, deps.name())
      if (!result.ok) throw new Error(result.message)
    },
    resize: (height) => deps.resize(height),
  }
}
