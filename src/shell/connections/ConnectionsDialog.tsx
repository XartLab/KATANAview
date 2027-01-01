// SPDX-License-Identifier: AGPL-3.0-only
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@katana-ui/react'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { ArrowLeft, MoreHorizontal, X } from 'lucide-react'
import { useState } from 'react'
import type { MessageDescriptor } from '@lingui/core'
import type { AgentPref } from '../../connections/agent/agents'
import type { ConnectionsPage, ShellDialog } from '../../panels/kit/types'
import type { ConsoleController } from '../../workspace/store'
import { isTradingProvider, formToOpen } from '../../connections/connect/connection'
import { DialogMenuContent } from '../../ui/DialogMenuContent'
import { iconButtonClass } from '../../ui/IconButton'
import { AgentsPane } from '../agents/AgentsPane'
import { announceConnected } from './connected-notice'
import { ConnectWindow } from './ConnectWindow'
import { ConnectionList } from './ConnectionList'
import { PaperAccountForm } from './PaperAccountForm'
import { ProviderLogo } from './ProviderLogo'
import { PAPER } from './ProviderMark'
import type { PaperMarket } from './use-paper-accounts'

// 「连接」窗（#380，#1455 重做）：打开就是连接列表（ConnectionList），没有页签。
// 「Agent」（邀请 Agent、连上来的列表）用的人少，
// 收在标题栏的菜单里，点进去是同一个窗里的一页，左上角返回（2026-12-30 用户定：第一眼不铺开）。
// 本机服务与行情通道的状态不在这里，在顶栏右上角的状态弹出层里（LocalServiceStatus）。

/** 窗里的页：add-account、add-market 是两块各自的「添加」，从列表进、返回列表。 */
type Page = ConnectionsPage | 'add-account' | 'add-market'

const TITLES: Record<Page, MessageDescriptor> = {
  'add-account': msg`添加交易账户`,
  'add-market': msg`添加行情数据`,
  connections: msg`连接`,
  agent: msg`Agent`,
}

type AddRequest = NonNullable<Extract<ShellDialog, { type: 'connections' }>['add']>

export function ConnectionsDialog({
  open,
  onOpenChange,
  page,
  connection,
  add,
  agent,
  onAgent,
  controller,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 打开时先显示哪一块；不给是连接列表。 */
  page?: ConnectionsPage
  /** 打开时直接展开这个连接的设置。 */
  connection?: string
  /** 给了就直接打开「添加」表单（provider 预选提供方）。 */
  add?: AddRequest
  agent: AgentPref
  onAgent: (next: AgentPref) => void
  controller: ConsoleController
}) {
  // 直接要开模拟账户的（下单、账户面板的「开本机模拟账户」）只开开户那一个窗，不在下面垫连接窗。
  // 记住市场：关窗那一下 add 已经清掉，开户窗还要在原地收起。
  const [paper, setPaper] = useState(add?.paperMarket)
  if (open && paper !== add?.paperMarket) setPaper(add?.paperMarket)
  if (paper)
    return (
      <PaperAccountWindow
        key={paper}
        open={open}
        market={paper}
        controller={controller}
        onClose={() => onOpenChange(false)}
      />
    )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="kc-conn"
        overlayClassName="kc-conn-veil"
        style={{ width: 'min(680px, calc(100vw - 24px))' }}
        // 打开时焦点落在窗口自己身上，不落在第一个按钮上：鼠标点开的人看不到一个没来由的焦点框，键盘按 Tab 照样从头走。
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          document.querySelector<HTMLElement>('.kc-conn')?.focus()
        }}
      >
        <DialogDescription bare className="kc-visually-hidden">
          <Trans>管理行情、账户与 Agent 连接</Trans>
        </DialogDescription>
        <ConnectionsBody
          initial={page ?? 'connections'}
          connection={connection}
          add={add}
          agent={agent}
          onAgent={onAgent}
          controller={controller}
          open={open}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function PaperAccountWindow({
  open,
  market,
  controller,
  onClose,
}: {
  open: boolean
  market: PaperMarket
  controller: ConsoleController
  onClose: () => void
}) {
  const { t } = useLingui()
  return (
    <ConnectWindow open={open} title={t`开本机模拟账户`} logo={<ProviderLogo provider={PAPER} />} onClose={onClose}>
      <PaperAccountForm
        controller={controller}
        initialMarket={market}
        onOpened={(id, name) => {
          // 选上这个账户、关窗回去接着下单；没拿到账户号就说一声去哪里选。
          if (id) controller.setTradeAccount(id)
          else announceConnected(t`已开本机模拟账户「${name}」，在下单面板里选它就能用。`)
          onClose()
        }}
      />
    </ConnectWindow>
  )
}

/** 要添加、但没指定哪一家（或那一家不用填表）时，先到选提供方那一页：说了要行情、或那家只有行情的去行情那页，别的去账户那页。 */
function firstPage(initial: ConnectionsPage, add: AddRequest | undefined): Page {
  if (!add || add.provider === 'ashare' || formToOpen(add) !== null) return initial
  return add.market || (add.provider && !isTradingProvider(add.provider)) ? 'add-market' : 'add-account'
}

// 内容只在窗口开着时挂载：当前块、「刚连上」的基线都从每次打开重新算起。
function ConnectionsBody({
  initial,
  connection,
  add,
  agent,
  onAgent,
  controller,
  open,
  onClose,
}: {
  initial: ConnectionsPage
  connection: string | undefined
  add?: AddRequest
  agent: AgentPref
  onAgent: (next: AgentPref) => void
  controller: ConsoleController
  open: boolean
  onClose: () => void
}) {
  const { t, i18n } = useLingui()
  const [current, setCurrent] = useState<Page>(firstPage(initial, add))
  // 离开过连接列表：打开时带的「添加」已经看过了，回来重新挂上列表不再弹。
  const [leftList, setLeftList] = useState(false)
  const [known] = useState<ReadonlySet<string>>(
    () => new Set(Object.keys(controller.store.state.prefs.agentPermissions.agents)),
  )
  return (
    <div className="kc-conn-body">
      <header className="kc-conn-head">
        {current !== 'connections' && (
          <button
            type="button"
            className={iconButtonClass()}
            aria-label={t`返回连接列表`}
            title={t`返回连接列表`}
            onClick={() => setCurrent('connections')}
          >
            <ArrowLeft />
          </button>
        )}
        <DialogTitle bare className="kc-conn-title">
          {i18n._(TITLES[current])}
        </DialogTitle>
        {current === 'connections' && (
          <DropdownMenu>
            <DropdownMenuTrigger className={iconButtonClass()} aria-label={t`更多`} title={t`更多`}>
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DialogMenuContent align="end">
              <DropdownMenuItem
                onSelect={() => {
                  setLeftList(true)
                  setCurrent('agent')
                }}
              >
                {i18n._(TITLES.agent)}
              </DropdownMenuItem>
            </DialogMenuContent>
          </DropdownMenu>
        )}
        <DialogClose className={iconButtonClass()} aria-label={t`关闭连接`}>
          <X />
        </DialogClose>
      </header>
      {(current === 'connections' || current === 'add-account' || current === 'add-market') && (
        <ConnectionList
          controller={controller}
          initialEditing={connection}
          add={leftList ? undefined : add}
          picking={current === 'add-account' ? 'account' : current === 'add-market' ? 'market' : null}
          onPicking={(kind) => setCurrent(kind === null ? 'connections' : `add-${kind}`)}
          onClose={onClose}
        />
      )}
      {current === 'agent' && (
        <div className="kc-conn-scroll">
          <AgentsPane controller={controller} agent={agent} onAgent={onAgent} known={known} open={open} />
        </div>
      )}
    </div>
  )
}
