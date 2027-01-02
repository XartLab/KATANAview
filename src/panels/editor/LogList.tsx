// SPDX-License-Identifier: AGPL-3.0-only
import type { PineLog } from '@katanaview/pine-wasm'
import type { Bar } from '@katanaview/chart'
import { SearchField } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useState } from 'react'
import { logPine } from '../../analysis/pine/study'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Segmented } from '../../ui/Segmented'
import { RowButton } from './RowButton'

/** 日志一次列这么多条，多的靠搜和筛。 */
const LOG_ROWS = 500

type Feed = { symbol: string; bars: readonly Bar[] }
type Written = Feed & { source: string; logs: readonly PineLog[]; dropped: number }

/** 脚本用 log.info / warning / error 写的话：能搜能筛，点一条，图跳到那根 K 线，光标跳到那一行。 */
export function LogList({
  source,
  ready,
  params,
  market,
  load,
  show,
}: {
  source: string
  /** 代码编得过才跑。 */
  ready: boolean
  /** 图层上改过的参数；没放到图上就是脚本自己的默认值。 */
  params: Parameters<typeof logPine>[1]
  /** 脚本用到的别的品种从哪取。 */
  market: Parameters<typeof logPine>[4]
  load: () => Promise<Feed | null>
  show: (at: { line?: number; symbol: string; bars: readonly Bar[]; bar: number }) => void
}) {
  const { t } = useLingui()
  useDisplayZone()
  const [written, setWritten] = useState<Written | null>(null)
  const [level, setLevel] = useState<'all' | PineLog['level']>('all')
  const [query, setQuery] = useState('')
  const feedNow = useEffectEvent(load)
  useEffect(() => {
    if (!ready) return
    let live = true
    void (async () => {
      const feed = await feedNow()
      if (!feed || !live) return
      const { logs, dropped } = await logPine(source, params, feed.symbol, feed.bars, market)
      if (live) setWritten({ ...feed, source, logs, dropped })
    })()
    return () => {
      live = false
    }
  }, [source, ready, params, market])
  const needle = query.trim().toLowerCase()
  const found = (written?.logs ?? []).filter(
    (log) => (level === 'all' || log.level === level) && log.message.toLowerCase().includes(needle),
  )
  return (
    <>
      <div className="kc-editor-step">
        <Segmented
          size="sm"
          label={t`日志级别`}
          value={level}
          onValue={(next) => setLevel(next as typeof level)}
          options={[
            ['all', t`全部`],
            ['info', t`消息`],
            ['warning', t`警告`],
            ['error', t`错误`],
          ]}
        />
        <SearchField
          size="sm"
          label={t`搜日志`}
          labels={{ clear: t`清空搜索` }}
          value={query}
          onValueChange={setQuery}
        />
      </div>
      {ready && written?.source !== source && <p>{t`正在跑…`}</p>}
      {written && written.logs.length === 0 && <p>{t`在脚本里写 log.info("…")，这里就会列出来`}</p>}
      <ol className="kc-editor-log" aria-label={t`脚本日志`}>
        {found
          .slice(-LOG_ROWS)
          .reverse()
          .map((log, i) => (
            <li key={found.length - i} data-level={log.level}>
              <time>{formatDateTime(written!.bars[log.bar]?.time ?? 0)}</time>
              <RowButton onClick={() => show({ ...written!, line: log.line, bar: log.bar })}>{log.message}</RowButton>
            </li>
          ))}
      </ol>
      {found.length > LOG_ROWS && <p>{t`只列最近 ${LOG_ROWS} 条，共 ${found.length + (written?.dropped ?? 0)} 条`}</p>}
    </>
  )
}
