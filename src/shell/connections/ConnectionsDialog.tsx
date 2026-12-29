// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@katana-ui/react'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Bot, Cable, Database, X } from 'lucide-react'
import { useState, type ComponentType } from 'react'
import type { MessageDescriptor } from '@lingui/core'
import type { AgentPref } from '../../connections/agent/agents'
import type { ConnectionsPage } from '../../panels/kit/types'
import type { ConsoleController } from '../../workspace/store'
import { iconButtonClass } from '../../ui/IconButton'
import { AgentsPane } from '../agents/AgentsPane'
import { ConnectionList } from './ConnectionList'
import { AshareRoutingPane } from './AshareRoutingPane'
import { DatasetSourcesPane } from './DatasetSourcesPane'
import { SourcesTransferPane } from './SourcesTransferPane'

// 「连接管理」窗（#380，#1455 重做）：顶上三页，连接 · 数据来源 · Agent。
// 「连接」照 ATAS X 的 Connections 窗（help.atas.net 72000612212，2026-12-30 读）：整窗一张表，一行一个连接，底部「添加连接」（ConnectionList）；
// 「数据来源」放只有接多个数据源的人才用得到的几块：配置包导入导出、A 股每种数据用哪个源、数据集来源；
// Agent 是一句可复制的话加连上来的 Agent 列表（OpenMarket 的「连接智能体」）。
// 本机服务与行情通道的状态不在这里，在顶栏右上角的状态弹出层里（LocalServiceStatus）。

const PAGES: readonly {
  id: ConnectionsPage
  name: MessageDescriptor
  icon: ComponentType<{ 'aria-hidden'?: boolean }>
}[] = [
  { id: 'connections', name: msg`连接`, icon: Cable },
  { id: 'sources', name: msg`数据来源`, icon: Database },
  { id: 'agent', name: msg`Agent`, icon: Bot },
]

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
        style={{ width: 'min(920px, calc(100vw - 24px))', height: 'min(600px, calc(100dvh - 24px))' }}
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
  const [current, setCurrent] = useState(initial)
  const [known] = useState<ReadonlySet<string>>(
    () => new Set(Object.keys(controller.store.state.prefs.agentPermissions.agents)),
  )
  return (
    <div className="kc-conn-body">
      <header className="kc-conn-head">
        <DialogTitle bare className="kc-conn-title">{t`连接管理`}</DialogTitle>
        <nav className="kc-conn-tabs" aria-label={t`连接分类`}>
          {PAGES.map(({ id, name, icon: Icon }) => (
            <button
              type="button"
              key={id}
              aria-current={id === current ? 'true' : undefined}
              onClick={() => setCurrent(id)}
            >
              <Icon aria-hidden />
              <span>{i18n._(name)}</span>
            </button>
          ))}
        </nav>
        <DialogClose className={iconButtonClass()} aria-label={t`关闭连接`}>
          <X />
        </DialogClose>
      </header>
      {current === 'connections' && (
        <ConnectionList controller={controller} initialEditing={connection} add={add} onClose={onClose} />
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
