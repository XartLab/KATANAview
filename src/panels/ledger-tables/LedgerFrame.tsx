// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { PanelState } from '../kit/PanelState'
import { useAnyConnected } from '../kit/use-connected'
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

/**
 * 账户面板的空态（只有它放入口）。其余台账面板没有账户时用 NoAccountsHint，不重复放这两个按钮（#1076）。
 * 没有账户时：写「还没有账户」和一句话，给补录成交、导入 CSV 两个入口。
 * 没有数据源连着时（首屏）这两个入口降成文字链接，让图表里的「连接」成为唯一的主按钮；连上以后再给回按钮。
 * 账户是什么、为什么只记不下单这些细节在帮助里（docs/user/trade-tables.md），空态里不讲。
 */
export function NoAccounts({ ctx }: { ctx: PanelContext }) {
  const connected = useAnyConnected()
  return (
    <PanelState
      title="还没有账户"
      actions={
        <>
          <Button variant={connected ? 'primary' : 'link'} onClick={() => ctx.openPanelDialog('execution')}>
            补录成交…
          </Button>
          <Button variant={connected ? undefined : 'link'} onClick={() => ctx.openPanelDialog('import')}>
            导入 CSV…
          </Button>
        </>
      }
    >
      <p>可以手动记一笔成交，或从 CSV 导入。</p>
    </PanelState>
  )
}

/** 账户面板以外的台账面板没有账户时的一行提示：入口都在账户面板，这里不放按钮（#1076）。 */
export function NoAccountsHint() {
  const { t } = useLingui()
  return <PanelState title={t`还没有账户，先在账户面板补录成交或导入 CSV`} />
}
