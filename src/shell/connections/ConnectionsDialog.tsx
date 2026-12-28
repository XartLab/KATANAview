// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@katana-ui/react'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Bot, Cable, X } from 'lucide-react'
import { useState, type ComponentType } from 'react'
import type { MessageDescriptor } from '@lingui/core'
import type { AgentPref } from '../../connections/agent/agents'
import type { ConnectionsPage } from '../../panels/kit/types'
import type { ConsoleController } from '../../workspace/store'
import { iconButtonClass } from '../../ui/IconButton'
import { AgentsPane } from '../agents/AgentsPane'
import { PaperAccountsPane } from './PaperAccountsPane'
import { ConnectionList } from './ConnectionList'
import { AshareRoutingPane } from './AshareRoutingPane'
import { DatasetSourcesPane } from './DatasetSourcesPane'
import { SourcesTransferPane } from './SourcesTransferPane'

// 「连接」窗（#380，#1458 换成连接列表）：左边两块导航（连接 · Agent），右边是那一块。
// 「连接」是 ATAS X 连接管理器那样的列表：一行一个连接，添加、测试、设置、删除、连接 / 断开都在行内（ConnectionList）；
// Agent 是一句可复制的话加连上来的 Agent 列表（OpenMarket 的「连接智能体」）。
// 窗里只有一张连接列表（#1649）：自定义数据源并进添加表单的提供方（「自定义 API…」），数据集来源折叠在列表下面（「高级：数据来源优先级」）。
// 窗口标题是「连接管理」，不和左栏的「连接」、右边的小标题同名。
// 本机服务与行情通道的状态不在这里，在顶栏右上角的状态弹出层里（LocalServiceStatus）。
// 版式沿用设置窗（左栏 + 右面板），所以和设置、外观是同一套样子。读取日期 2026-10-18，参照见 connections/connection-view.ts。

const PAGES: readonly {
  id: ConnectionsPage
  name: MessageDescriptor
  icon: ComponentType<{ 'aria-hidden'?: boolean }>
}[] = [
  { id: 'connections', name: msg`连接`, icon: Cable },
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
        className="kc-settings kc-conn"
        style={{ width: 'min(800px, calc(100vw - 24px))', height: 'min(580px, calc(100dvh - 24px))' }}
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
  const found = PAGES.find((item) => item.id === current)
  const paper = current === 'connections' ? add?.paperMarket : undefined
  const title = paper ? t`模拟交易` : found ? i18n._(found.name) : ''
  return (
    <div className="kc-settings-body">
      <nav className="kc-settings-nav" aria-label={t`连接分类`}>
        <DialogTitle bare className="kc-settings-owner">{t`连接管理`}</DialogTitle>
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
      <section className="kc-settings-panel" aria-label={title}>
        <header className="k-dlg-head">
          <h3 className="kc-conn-title">{title}</h3>
          <DialogClose className={iconButtonClass()} aria-label={t`关闭连接`}>
            <X />
          </DialogClose>
        </header>
        <div className="kc-conn-content">
          {paper && <PaperAccountsPane controller={controller} initialMarket={paper} onOpened={onClose} />}
          {current === 'connections' && !paper && (
            <>
              <ConnectionList controller={controller} initialEditing={connection} add={add} onClose={onClose} />
              <SourcesTransferPane controller={controller} />
              <PaperAccountsPane controller={controller} />
              <AshareRoutingPane />
              <DatasetSourcesPane controller={controller} connections={connections} />
            </>
          )}
          {current === 'agent' && (
            <AgentsPane controller={controller} agent={agent} onAgent={onAgent} known={known} open={open} />
          )}
        </div>
      </section>
    </div>
  )
}
