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
import type { ConnectionsPage } from '../../panels/kit/types'
import type { ConsoleController } from '../../workspace/store'
import { needsForm } from '../../connections/connect/connection'
import { DialogMenuContent } from '../../ui/DialogMenuContent'
import { iconButtonClass } from '../../ui/IconButton'
import { AgentsPane } from '../agents/AgentsPane'
import { ConnectionList } from './ConnectionList'
import { AshareRoutingPane } from './AshareRoutingPane'
import { DatasetSourcesPane } from './DatasetSourcesPane'
import { SourcesTransferPane } from './SourcesTransferPane'

// 「连接」窗（#380，#1455 重做）：打开就是连接列表（ConnectionList），没有页签。
// 「数据来源」（配置包导入导出、A 股每种数据用哪个源、数据集来源）和「Agent」（邀请 Agent、连上来的列表）用的人少，
// 收在标题栏的菜单里，点进去是同一个窗里的一页，左上角返回（2026-12-30 用户定：第一眼不铺开）。
// 本机服务与行情通道的状态不在这里，在顶栏右上角的状态弹出层里（LocalServiceStatus）。

/** 窗里的页：add 是「添加连接」，从列表进、返回列表。 */
type Page = ConnectionsPage | 'add'

const TITLES: Record<Page, MessageDescriptor> = {
  add: msg`添加连接`,
  connections: msg`连接`,
  sources: msg`数据来源`,
  agent: msg`Agent`,
}

export function ConnectionsDialog({
  open,
  onOpenChange,
  page,
  connection,
  add,
  connections,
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
  add?: { provider?: string; paperMarket?: 'ashare' | 'crypto'; matching?: 'sandbox' }
  connections: readonly string[]
  agent: AgentPref
  onAgent: (next: AgentPref) => void
  controller: ConsoleController
}) {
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
          <Trans>管理连接（行情和交易账户）和连到界面的 Agent，改动即时生效。</Trans>
        </DialogDescription>
        <ConnectionsBody
          initial={page ?? 'connections'}
          connection={connection}
          add={add}
          connections={connections}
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

// 内容只在窗口开着时挂载：当前块、「刚连上」的基线都从每次打开重新算起。
function ConnectionsBody({
  initial,
  connection,
  add,
  connections,
  agent,
  onAgent,
  controller,
  open,
  onClose,
}: {
  initial: ConnectionsPage
  connection: string | undefined
  add?: { provider?: string; paperMarket?: 'ashare' | 'crypto'; matching?: 'sandbox' }
  connections: readonly string[]
  agent: AgentPref
  onAgent: (next: AgentPref) => void
  controller: ConsoleController
  open: boolean
  onClose: () => void
}) {
  const { t, i18n } = useLingui()
  const [current, setCurrent] = useState<Page>(
    // 「添加连接」没有指定哪一家（或那一家不用填表）时，先到选提供方那一页。
    add && !add.paperMarket && !(add.provider && needsForm(add.provider)) ? 'add' : initial,
  )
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
              <DropdownMenuItem onSelect={() => setCurrent('sources')}>{i18n._(TITLES.sources)}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setCurrent('agent')}>{i18n._(TITLES.agent)}</DropdownMenuItem>
            </DialogMenuContent>
          </DropdownMenu>
        )}
        <DialogClose className={iconButtonClass()} aria-label={t`关闭连接`}>
          <X />
        </DialogClose>
      </header>
      {(current === 'connections' || current === 'add') && (
        <ConnectionList
          controller={controller}
          initialEditing={connection}
          add={add}
          picking={current === 'add'}
          onPicking={(picking) => setCurrent(picking ? 'add' : 'connections')}
          onClose={onClose}
        />
      )}
      {current === 'sources' && (
        <div className="kc-conn-scroll kc-conn-sources">
          <SourcesTransferPane controller={controller} />
          <AshareRoutingPane />
          <DatasetSourcesPane controller={controller} connections={connections} />
        </div>
      )}
      {current === 'agent' && (
        <div className="kc-conn-scroll">
          <AgentsPane controller={controller} agent={agent} onAgent={onAgent} known={known} open={open} />
        </div>
      )}
    </div>
  )
}
