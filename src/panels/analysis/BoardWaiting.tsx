// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { CN_PENDING } from '../../analysis/cn-pending'

// 看板底下一行「未接入」（#2271 第 1 条）：模板里写了、数据源未接入的块不占格子，收在这里；
// 每一项点开写缺什么、哪个连接给（pendingModule 里写的缺口）。接上后块换成真工具，这一项自己少掉。
export function BoardWaiting({ tools }: { tools: readonly string[] }) {
  const { t, i18n } = useLingui()
  const items = tools.flatMap((id) => {
    const module = CN_PENDING.find((item) => item.id === id)
    return module ? [{ id, name: i18n._(module.name), need: i18n._(module.need) }] : []
  })
  if (items.length === 0) return null
  return (
    <div className="kc-board-waiting" role="group" aria-label={t`未接入的组件`}>
      <span className="kc-board-waiting-tag">{t`未接入`}</span>
      {items.map((item, index) => (
        <span key={item.id} className="kc-board-waiting-item">
          {index > 0 ? (
            <span className="kc-board-banner-dot" aria-hidden="true">
              ·
            </span>
          ) : null}
          <Popover>
            <PopoverTrigger className="kc-board-waiting-btn" data-waiting={item.id}>
              {item.name}
            </PopoverTrigger>
            <PopoverContent
              appearance={{ variant: 'menu' }}
              side="top"
              align="start"
              sideOffset={6}
              className="kc-board-waiting-pop"
              aria-label={t`「${item.name}」未接入`}
            >
              <b>{item.name}</b>
              <p>{item.need}</p>
              <p className="kc-board-waiting-where">{t`哪个连接给：还没有能给的连接`}</p>
            </PopoverContent>
          </Popover>
        </span>
      ))}
    </div>
  )
}
