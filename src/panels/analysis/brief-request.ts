// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import type { BriefModule } from '../../analysis/brief/doc'
import { beijingDate, JUDGEABLE, nextTradingDay, settledAt } from '../../analysis/brief/judge'

// 稿件格的交易日与「让 Agent 写」发出去的那句话（规格 #1802）。纯函数，时间从外面给。

/**
 * 格子看哪一天：看板工具条上选了交易日就是那天；没选时，早报看「正在交易或即将开盘的那一天」，
 * 复盘与明日验证看最近一个已收盘定稿（北京 15:05）的交易日。
 */
export function briefDate(module: BriefModule, chosen: string | null, now: number): string {
  if (chosen) return chosen
  const today = beijingDate(now)
  const trading = isTradingDay(today, 'cn')
  if (module === 'morning') return trading && now < settledAt(today) ? today : nextTradingDay(today)
  return trading && now >= settledAt(today) ? today : previousTradingDay(today, 'cn')
}

/** 早报用哪一天的数：它要开盘的那天的前一个交易日。 */
export const morningDataDate = (date: string): string => previousTradingDay(date, 'cn')

/** 带交易日参数、写稿时推荐引的数据集（A 股的标准数据集，编号见市场包的 wire/cn）。指数写了交易日是那天的日 K（#2755）。 */
const DATED: readonly [string, Record<string, unknown>][] = [
  ['cn.sentiment', {}],
  ['cn.ladder', {}],
  ['cn.limitUp', {}],
  ['cn.broken', {}],
  ['cn.limitDown', {}],
  ['cn.prevLimitUp', {}],
  ['cn.themes', {}],
  ['cn.dragonTiger', {}],
  ['cn.indices', {}],
  ['cn.breadth', {}],
  ['cn.boards', { type: 'concept' }],
  ['cn.boards', { type: 'industry' }],
]

/** 发给 Agent 的那句话里的机器行：模拟 Agent 按它认模块与日期（connections/alice-sim.ts）。 */
export const requestLine = (module: BriefModule, date: string, next: string | null): string =>
  `katana-brief module=${module} tradeDate=${date}${next ? ` nextDay=${next}` : ''}`

/**
 * 「让 Agent 写」发出去的话：要哪一天的哪个模块、怎么交稿、能引哪些数据集（只列现在有连接提供的）。
 * 复盘总结顺带要明天的明日验证（第二个代码块）。
 */
export function briefRequest(
  module: BriefModule,
  date: string,
  name: string,
  provided: (dataset: string) => boolean,
): string {
  const dataDate = module === 'morning' ? morningDataDate(date) : date
  const next = nextTradingDay(date)
  const datasets = [
    ...DATED.filter(([id]) => provided(id)).map(
      ([id, params]) => `- ${id} ${JSON.stringify({ ...params, date: dataDate })}`,
    ),
    ...(module === 'morning' && provided('news.items') ? ['- news.items {}'] : []),
  ]
  const judgeable = [...JUDGEABLE].filter(provided).join(', ')
  const lines = [
    module === 'nextDay'
      ? t`请写 ${next} 要验证的条件（明日验证，${date} 收盘后写），放进 KATANA 的 A 股看板。`
      : t`请写 ${date} 的${name}，放进 KATANA 的 A 股看板。`,
    t`用 katana-brief 代码块交稿，格式见 llms.txt 的「Write briefs」一节：句式里不写数字，数都用槽位引数据集里的某一行，由 KATANA 填；每句至少引一处数据，引不上的句子不会显示。`,
    requestLine(module, date, module === 'recap' ? next : null),
    t`可以引的数据集与参数：`,
    ...datasets,
  ]
  if (module === 'recap')
    lines.push(
      t`另用第二个代码块交 ${next} 的明日验证（module 写 nextDay，tradeDate 写 ${date}）；条件只能用这些按日存档的数据集：${judgeable}。`,
    )
  if (module === 'nextDay') lines.push(t`条件只能用这些按日存档的数据集：${judgeable}。`)
  if (module !== 'morning' && provided('cn.boards'))
    lines.push(t`板块条件的 subject 要写 params.type（concept 或 industry），key 写板块代码。`)
  return lines.join('\n')
}
