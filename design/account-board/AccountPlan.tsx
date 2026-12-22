// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { Button } from '@katana-ui/react'
import type { ConsoleController } from '../../src/workspace/store'
import { Review } from './Review'

// WorkspaceCanvas 按工作台的注册表挂 TradingAccount，白板只提供尺寸和跳转。
export function AccountPlan({
  controller,
  widget,
  children,
}: {
  controller: ConsoleController
  widget: string
  children: ReactNode
}) {
  const set = (key: string, value: string | boolean) => controller.panelAction(widget, { type: 'set', key, value })
  return (
    <Review
      panel={children}
      foot={(expand) => (
        <>
          <Button
            size="sm"
            onClick={() => {
              expand()
              set('accountList', false)
              set('accountTab', 'journal')
              set('page', 'nav')
              set('navUnderwater', true)
            }}
          >
            查看账户水下回撤
          </Button>
          <span>账户 → 交易日志 → 净值 · 需可用净值记录</span>
          <a href="?solo=quant-equity">回测权益与回撤 · 示例 ↗</a>
          <a href="?solo=watchlist-risk">自选波动与回撤 ↗</a>
        </>
      )}
    />
  )
}
