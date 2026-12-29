// SPDX-License-Identifier: AGPL-3.0-only
import type { CnSectorTarget } from '@katanaview/market/cn-watch-rules'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { openSourceIds } from '../../connections/connect/connection'
import { useServiceSources } from '../../connections/sources/data-sources'
import { datasetProvider } from '../../connections/sources/sources'
import type { PanelHost } from '../kit/host'

// 板块规则与「板块成分」范围能选的板块（#3038）：概念与行业取 cn.fundFlow（新浪的板块，代码跟服务取成分的 cn.boardMembers 是同一套，
// 见 packages/market/src/wire/cn/history.ts 的说明），指数取 cn.indices。取数走「数据集来源」里选的来源（同 Agent 的 datasets.read）。
// 取不到就是空表，编辑器里写「取不到板块列表」，不画样本。

export type BoardOptions = { status: 'loading' | 'ready' | 'missing'; targets: readonly CnSectorTarget[] }

const LISTS = [
  { kind: 'concept', dataset: 'cn.fundFlow', params: { type: 'concept' } },
  { kind: 'industry', dataset: 'cn.fundFlow', params: { type: 'industry' } },
  { kind: 'index', dataset: 'cn.indices', params: {} },
] as const

export function useBoardOptions(store: PanelHost['store']): BoardOptions {
  // 选择器每次回新数组：按内容拼成字，内容没变不重取。
  const connectionKey = useSelector(store, (state) => openSourceIds(state.prefs.connections).join('\n'))
  const choices = useSelector(store, (state) => state.prefs.datasetSources)
  // 本机服务的数据源清单变了（连上、重连）要重取。
  const service = useServiceSources()
  const [options, setOptions] = useState<BoardOptions>({ status: 'loading', targets: [] })
  useEffect(() => {
    const abort = new AbortController()
    const load = async () => {
      const found: CnSectorTarget[] = []
      let any = false
      for (const list of LISTS) {
        const provider = datasetProvider(list.dataset, connectionKey === '' ? [] : connectionKey.split('\n'), choices)
        if (!provider) continue
        try {
          const table = await provider.query(list.dataset, list.params, abort.signal)
          any = true
          for (const row of table.rows) {
            const code = list.kind === 'index' ? row.symbol : row.code
            const name = row.name
            if (typeof code === 'string' && code !== '' && typeof name === 'string' && name !== '')
              found.push({ kind: list.kind, code, name })
          }
        } catch {
          // 一张取不到不影响别的两张
        }
      }
      if (!abort.signal.aborted) setOptions({ status: any ? 'ready' : 'missing', targets: found })
    }
    void load()
    return () => abort.abort()
  }, [connectionKey, choices, service])
  return options
}
