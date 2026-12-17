// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { useNewsProvider } from './use-news-provider'

// news.meta：各市场的影响类型表，和标注模型配没配（tagging）。过滤条的影响类型选项、「没配标注模型」的说明用它。

export type NewsMeta = { impacts: readonly string[]; tagging: boolean | null; rows: readonly DatasetRow[] }

export function useNewsMeta(): NewsMeta {
  const provider = useNewsProvider('news.meta')
  const source = provider?.source ?? null
  const [meta, setMeta] = useState<{ source: string; value: NewsMeta } | null>(null)
  const current = useEffectEvent(() => provider)
  useEffect(() => {
    if (!source) return
    const controller = new AbortController()
    current()
      ?.query('news.meta', {}, controller.signal)
      .then((table) => {
        if (controller.signal.aborted) return
        const impacts = [...new Set(table.rows.flatMap((row) => (typeof row.impact === 'string' ? [row.impact] : [])))]
        // 任一市场配了模型就算配了；一行都没有是「不知道」（null），不当成没配。
        const tagging = table.rows.length === 0 ? null : table.rows.some((row) => row.tagging === true)
        setMeta({ source, value: { impacts, tagging, rows: table.rows } })
      })
      .catch(() => {
        // 取不到就当不知道：过滤条照常显示，影响类型的选项只列已载入行里有的
      })
    return () => controller.abort()
  }, [source])
  return meta?.source === source ? meta.value : { impacts: [], tagging: null, rows: [] }
}
