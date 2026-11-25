// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { DatasetSpec } from '@katanaview/market/wire/dataset'
import { activeTool, type MyTool } from '../../analysis/tools'
import { datasetProvider, type DatasetChoices } from '../../connections/sources'

// 看板的来源行（精密仪器式的一行点阵小字，照盈亏归因的写法）：「来源 · 东方财富 · 30 秒刷新 · 非官方 API」。
// 只写这一格取的数据集声明的事：提供方、刷新方式、是不是官方接口；长说明收在格头的信息按钮里。
// 一屏的格子大多取自同一个来源，逐格重复同一行是噪音（#2271 第 8 条，盘后复盘一屏重复 8 次）：看板报头写一次汇总（boardSources），
// 格子里只在自己的来源跟报头不同时才写。

/** 提供方编号对应的界面名（本机服务里的标准 A 股数据集用到的几家）；没登记的原样写编号。 */
const PROVIDERS: Record<string, ReturnType<typeof msg>> = {
  eastmoney: msg`东方财富`,
  ths: msg`同花顺`,
  tencent: msg`腾讯`,
  sina: msg`新浪`,
  sim: msg`模拟行情`,
}

export function sourceLine(i18n: I18n, specs: readonly DatasetSpec[]): string | null {
  if (specs.length === 0) return null
  const providers = [...new Set(specs.map((spec) => spec.origin.provider))].map((id) =>
    PROVIDERS[id] ? i18n._(PROVIDERS[id]) : id,
  )
  const seconds = specs.flatMap((spec) => (spec.refresh.kind === 'interval' ? [spec.refresh.seconds] : []))
  const parts = [i18n._(msg`来源`), providers.join(' + ')]
  if (seconds.length > 0) parts.push(i18n._(msg`${Math.min(...seconds)} 秒刷新`))
  else if (specs.some((spec) => spec.refresh.kind === 'push')) parts.push(i18n._(msg`推送`))
  parts.push(specs.every((spec) => spec.origin.official) ? i18n._(msg`官方接口`) : i18n._(msg`非官方 API`))
  return parts.join(' · ')
}

/** 这些数据集现在各由哪个来源提供、它们的说明；有一个没有来源提供就是 null（格子写缺什么，不写来源）。 */
export function providedSpecs(
  datasets: readonly string[],
  connections: readonly string[],
  choices: DatasetChoices = {},
): DatasetSpec[] | null {
  const providers = datasets.map((id) => datasetProvider(id, connections, choices))
  return providers.every((provider) => provider !== null) ? providers.map((provider) => provider.spec) : null
}

/** 一个工具现在的来源行：没有来源提供（有数据集缺着）或不取数据集（仓位计算器之类）是 null。 */
export function toolSourceLine(
  i18n: I18n,
  tool: string,
  mine: readonly MyTool[],
  connections: readonly string[],
  choices: DatasetChoices,
): string | null {
  const specs = providedSpecs([...activeTool(tool, '', mine).datasets], connections, choices)
  return specs ? sourceLine(i18n, specs) : null
}

/**
 * 看板的来源汇总：header 是各格来源行里出现最多的那一条（并列取先出现的），写在看板报头；
 * 一格自己的来源行跟 header 不一样才在格子里写（perTile），一样的不重复。没有一格有来源时没有 header。
 */
export function boardSources<K>(lines: ReadonlyMap<K, string | null>): {
  header: string | null
  perTile: Map<K, string>
} {
  const counts = new Map<string, number>()
  for (const line of lines.values()) if (line !== null) counts.set(line, (counts.get(line) ?? 0) + 1)
  let header: string | null = null
  let best = 0
  for (const [line, count] of counts)
    if (count > best) {
      header = line
      best = count
    }
  const perTile = new Map<K, string>()
  for (const [key, line] of lines) if (line !== null && line !== header) perTile.set(key, line)
  return { header, perTile }
}
