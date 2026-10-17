// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { useLedgerState } from './use-ledger'

// 四张表共用的外框：台账还在加载、旧格式只读、存不下时的说明。台账本身的状态在 ledger-store.ts（决策记录 0014）。

export function LedgerFrame({ ctx, children }: { ctx: PanelContext; children: ReactNode }) {
  const state = useLedgerState()
  if (state === 'loading') return <PanelState tag="加载" title="台账加载中" />
  if (state === 'locked')
    return (
      <PanelState
        tag="只读"
        title="台账是旧格式"
        actions={
          <>
            <Button onClick={() => ctx.openPanelDialog('export')}>导出整库…</Button>
            <Button onClick={() => ctx.openPanelDialog('reset')}>重置台账…</Button>
          </>
        }
      >
        <p>这份代码读不懂库里的格式，为了不丢你敲进去的记录，台账先只读。先导出，再重置，然后用导入把记录放回来。</p>
      </PanelState>
    )
  return (
    <div className="kc-lt">
      {state === 'unavailable' && (
        <p className="kc-lt-note is-warn" role="status">
          浏览器不让存数据（隐私窗口等）：记录只在这次打开页面期间有，关掉就没了。要留就导出整库。
        </p>
      )}
      {state === 'unsaved' && (
        <p className="kc-lt-note is-warn" role="status">
          上一次改动没存下，只在这次打开页面期间有。先导出整库，再查浏览器的存储空间。
        </p>
      )}
      <div className="kc-lt-body">{children}</div>
    </div>
  )
}

/** 没有账户时：写「还没有账户」，给补录成交、导入 CSV 两个入口。 */
export function NoAccounts({ ctx }: { ctx: PanelContext }) {
  return (
    <PanelState
      tag="空"
      title="还没有账户"
      actions={
        <>
          <Button variant="primary" onClick={() => ctx.openPanelDialog('execution')}>
            补录成交…
          </Button>
          <Button onClick={() => ctx.openPanelDialog('import')}>导入 CSV…</Button>
        </>
      }
    >
      <p>
        绑不了 API 的账户，成交由你补录或从 CSV
        导入，记在这台电脑的浏览器里。账户可以在补录时新建；这里只记已经发生的成交，不下单。
      </p>
    </PanelState>
  )
}
