// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { DatasetSpec } from '@katanaview/market/wire/dataset'
import { datasetProvider, type DatasetChoices } from '../../connections/sources'

// 看板格底下的来源行（精密仪器式的一行点阵小字，照盈亏归因的写法）：「SOURCE · 东方财富 · 30 秒刷新 · 非官方 API」。
// 只写这一格取的数据集声明的事：提供方、刷新方式、是不是官方接口；长说明收在格头的信息按钮里。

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
  const parts = ['SOURCE', providers.join(' + ')]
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
