// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// 启动时的回测凭据：从回测点「启动」时，界面把那份回测的条件和结果随启动指令交给服务，服务跟启动要求的限额存在一起
//（engine-budgets.json），随 engine.watch 发回来。只给人看，不发给引擎，也不参与任何拦截。
// 报告本身不存：图上还是那份回测时能重跑出来，改掉了就看这里的摘要。

const text = z.string().max(200)
const ms = z.number().int().nonnegative()
const values = z
  .record(z.string().min(1).max(128), z.union([z.number(), z.boolean(), text]))
  .refine((value) => Object.keys(value).length <= 100, 'at most 100 parameters')
const from = z.enum(['user', 'script', 'venue', 'none'])

const backtestSchema = z.object({
  /** 图表的周期编号（M1、H4）。 */
  timeframe: text,
  /** 头尾两根 K 线的开盘时刻。 */
  from: ms,
  to: ms,
  bars: z.number().int().nonnegative(),
  /** K 线从哪个数据源来（编号）。 */
  source: text.nullable(),
  /** 按什么成本算的，写法照回测的 RunCosts；fundingShort 是资金费历史不够长、没算成。 */
  costs: z.object({
    commission: z.number().nullable(),
    commissionFrom: from,
    slippage: z.number().nullable(),
    slippageFrom: from,
    funding: z.enum(['none', 'off', 'failed', 'engine', 'wanted']),
    fundingShort: z.boolean(),
  }),
  capital: z.number(),
  /** 收益含没平的浮动；drawdown 是权益从高点回落的最大金额（正数）。 */
  result: z.object({
    profit: z.number(),
    profitRate: z.number(),
    drawdown: z.number(),
    drawdownRate: z.number(),
    trades: z.number().int().nonnegative(),
  }),
  /** 参数是优化里挑的：一共试过几组；[from, split) 用来挑，[split, to] 只用来核对。不是优化来的是 null。 */
  tuning: z.object({ tried: z.number().int().nonnegative(), from: ms, split: ms, to: ms }).nullable(),
  /** 拿它认图上现在是不是还是这份回测（current-report.ts）。asked 是条件的指纹。 */
  report: z.object({
    chartId: text,
    layerId: text,
    symbol: text,
    asked: text,
    span: z.object({ slot: text, from: ms, to: ms, chart: z.boolean() }),
  }),
})

export const launchRecordSchema = z.object({
  strategyId: text,
  /** 启动时引擎跑的策略版本，服务头一次看到这个实例在跑时记下；没有是还没看到。 */
  version: text.optional(),
  /** 引擎的品种编号；symbol 是图上的写法。 */
  instrument: text,
  symbol: text,
  /** 回测用的参数。 */
  params: values,
  /** 启动窗口里改过、跟回测不一样的参数。 */
  changed: values,
  backtest: backtestSchema,
})

export type LaunchRecord = z.output<typeof launchRecordSchema>
export type LaunchBacktest = LaunchRecord['backtest']
export type ReportRef = LaunchBacktest['report']
