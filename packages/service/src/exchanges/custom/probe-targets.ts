// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450）的「重新检测」（#2784）：每个连接是一个只有数据集检测的源（ashare/probe.ts 的 ProbeTarget，datasetsOnly），
// 配置里的每个数据集一行：经这个连接的适配器真取一次（同界面取数走的那条路，限频按配置的 rpm 排队），记行数、耗时与错误原文。
// 限频就是配置里这个数据集的 rpm；按配置接的数据源没有批量上限这一项（一次请求一张表），写 null。
// 参数：标准数据集的参数都有默认（date 不写是今天）；要品种的（symbol）拿贵州茅台试，同 A 股的检测。取不到时的原文照写，界面上「试取一次」能换参数。
// 每项最多等配置的 timeout 再加一次限频间隔（请求口先排队再发）。

import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { ProbeTarget } from '../ashare/probe.ts'
import { PROBE_SAMPLE } from '../ashare/probe.ts'
import { gapMsOf } from './config.ts'
import { definitionOf } from './datasets.ts'
import type { CustomSources } from './sources.ts'

/** 检测用的参数：定义里有 symbol 的给样本品种，别的用定义的默认。 */
function probeParams(dataset: string): Record<string, unknown> {
  const shape = (definitionOf(dataset)?.params as { shape?: Record<string, unknown> } | undefined)?.shape
  return shape && 'symbol' in shape ? { symbol: PROBE_SAMPLE } : {}
}

export function customProbeTargets(custom: CustomSources, clock: ServiceClock): () => ProbeTarget[] {
  return () =>
    custom.list().flatMap((adapter): ProbeTarget[] => {
      const info = adapter.info()
      const config = custom.config(info.id)
      if (!config) return []
      let opened: ReturnType<typeof adapter.open> | null = null
      return [
        {
          id: info.id,
          name: info.name,
          provides: [],
          datasetsOnly: true,
          open: () => ({}),
          probes: Object.entries(config.datasets).map(([dataset, settings]) => ({
            id: dataset,
            label: definitionOf(dataset)?.name ?? dataset,
            limits: { rpm: settings.rpm, batch: null },
            timeoutMs: settings.timeout * 1000 + gapMsOf(settings.rpm),
            run: async (signal) => {
              opened ??= adapter.open(clock)
              if (!opened.query) throw new Error(`${info.id} has no query`)
              const table = await opened.query(dataset, probeParams(dataset), signal)
              return /*i18n*/ {
                id: 'service.ashare.probe.detail.rows',
                message: '{count} 行',
                values: { count: table.rows.length },
              }
            },
          })),
        },
      ]
    })
}
