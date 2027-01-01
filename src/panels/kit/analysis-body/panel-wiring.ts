// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useSyncExternalStore } from 'react'
import { serviceSources } from '../../../connections/sources/service-sources'
import {
  datasetProvider,
  sourceById,
  sourceFor,
  sourceParts,
  type DatasetChoices,
  type DatasetProvider,
} from '../../../connections/sources/sources'
import type { DataSource } from '../../../connections/sources/source-types'

// 一个分析面板接着哪些来源（#3728）。面板的函数、件随时会问「这个数据集、这个品种现在由谁供」，问过的连同当时的答案记下来；
// 本机服务的清单一变就把问过的重问一遍，有一个答案不同才换版本，面板跟着重建、重新取数。
// 没问过的不管：清单在打开后半分钟里会变好几次，多半是面板用不着的来源。问到「没有」也记，后来接上了就算变了。

export type WiringSources = {
  dataset: (id: string) => DatasetProvider | null
  symbol: (ref: string) => DataSource | null
}

export type PanelWiring = WiringSources & {
  version: () => number
  /** 清单变了：重问一遍，答案变了返回 true（版本加一，记录清空，由新一版的面板重新问）。 */
  refresh: () => boolean
  readonly session?: number | ''
}

/** 供数的人与表的形状：有一样不同，手里的数就要重取。 */
const datasetAnswer = (provider: DatasetProvider | null) =>
  provider && JSON.stringify([provider.source, provider.name, provider.spec])

/** 品种的来源能做什么；名称旁的说明、连接好坏这类字常变，不影响取数，不算。公式品种看每条腿。 */
const symbolAnswer = (source: DataSource | null) =>
  source &&
  JSON.stringify(
    sourceParts(source.id).map((id) => {
      const part = sourceById(id) ?? source
      return [id, part.state, Object.keys(part.missing ?? {}).sort(), part.adjust, part.nativeBars]
    }),
  )

export function createPanelWiring(sources: WiringSources, session?: number | ''): PanelWiring {
  const datasets = new Map<string, string | null>()
  const symbols = new Map<string, string | null>()
  let version = 0
  return {
    session,
    // 只记第一次的答案：清单刚变、还没重问时又有人来问，记成新答案就看不出先问的那个已经旧了。
    dataset(id) {
      const provider = sources.dataset(id)
      if (!datasets.has(id)) datasets.set(id, datasetAnswer(provider))
      return provider
    },
    symbol(ref) {
      const source = sources.symbol(ref)
      if (!symbols.has(ref)) symbols.set(ref, symbolAnswer(source))
      return source
    },
    version: () => version,
    refresh() {
      const changed =
        [...datasets].some(([id, answer]) => datasetAnswer(sources.dataset(id)) !== answer) ||
        [...symbols].some(([ref, answer]) => symbolAnswer(sources.symbol(ref)) !== answer)
      if (!changed) return false
      datasets.clear()
      symbols.clear()
      version += 1
      return true
    },
  }
}

/** 面板接线：version 变了就该重建。session 是这个面板跟着的回放段，换了段来源也换，从头记。 */
export function usePanelWiring(connections: readonly string[], choices: DatasetChoices, session: number | '') {
  const wiring = useMemo(
    () =>
      createPanelWiring(
        {
          dataset: (id) => datasetProvider(id, connections, choices),
          symbol: (ref) => sourceFor(ref, connections),
        },
        session,
      ),
    [connections, choices, session],
  )
  const subscribe = useMemo(
    () => (changed: () => void) => {
      // 从画出来到订上之间清单可能已经变过。
      wiring.refresh()
      return serviceSources.subscribe(() => {
        if (wiring.refresh()) changed()
      })
    },
    [wiring],
  )
  const version = useSyncExternalStore(subscribe, wiring.version, wiring.version)
  const current = useMemo<PanelWiring>(
    () => ({
      dataset: wiring.dataset,
      symbol: wiring.symbol,
      version: () => version,
      refresh: wiring.refresh,
      session: wiring.session,
    }),
    [wiring, version],
  )
  return { wiring: current, version }
}
