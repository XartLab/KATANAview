// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { PanelTop } from 'lucide-react'
import { usePanelHost } from '../kit/host'

// 对话里「已打开」的小卡（#2404）：这段对话里呈现过的白板与分析卡片，点了重新呈现（白板被删了的不列）。
// 呈现的记录按会话号对：人点卡片上的「打开」带着这段对话的会话号；Agent 经 window.katana.present 打开的，对得上它连接时报的 session 才会列在这里。
// 最多列最近三张：对话下面不堆成一排（视觉取值）。

const SHOWN = 3

export function OpenedCards({ session }: { session: string }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const log = useSelector(host.store, (state) => state.presentLog)
  const docs = useSelector(host.store, (state) => state.prefs.whiteboards)
  const cards = log
    .filter((record) => record.session === session)
    .flatMap((record) => {
      if (record.what.kind === 'whiteboard') {
        const boardId = record.what.boardId
        const doc = docs.find((item) => item.id === boardId)
        return doc ? [{ record, label: t`已打开：白板 · ${doc.name}` }] : []
      }
      let title = ''
      try {
        const parsed = JSON.parse(record.what.definition) as { title?: unknown }
        title = typeof parsed.title === 'string' ? parsed.title : ''
      } catch {
        /* 定义读不出来就只写类别 */
      }
      return [{ record, label: title ? t`已打开：分析 · ${title}` : t`已打开：分析` }]
    })
    .slice(0, SHOWN)
  if (cards.length === 0) return null
  return (
    <div className="kc-chat-opened" role="group" aria-label={t`这段对话里打开过的内容`}>
      {cards.map(({ record, label }) => (
        <button
          key={`${record.at}-${label}`}
          type="button"
          className="kc-chat-opened-card"
          title={t`重新打开`}
          onClick={() => host.present(record.what, { session })}
        >
          <PanelTop aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  )
}
