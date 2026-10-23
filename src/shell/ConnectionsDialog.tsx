// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog } from '@base-ui/react/dialog'
import { ChartCandlestick, Bot, Wallet, X } from 'lucide-react'
import { useState, type ComponentType } from 'react'
import { connectedCount, describeSourceCard } from '../connections/connection-view'
import { useServiceSources } from '../connections/data-sources'
import type { AgentPref } from '../connections/agents'
import type { ConnectionsPage } from '../panels/kit/types'
import type { ConsoleController } from '../workspace/store'
import { AccountsPane } from './AccountsPane'
import { AgentsPane } from './AgentsPane'
import { CustomSourcesPane } from './CustomSourcesPane'
import { DataSourcesPane } from './DataSourcesPane'
import { DatasetSourcesPane } from './DatasetSourcesPane'
import { useLocalService, useServiceLink } from './LocalServiceStatus'

// 「连接」窗（#380）：左边三块导航（行情数据源 · 交易账户 · Agent），右边是那一块。
// 行情数据源与交易账户是带 logo 的卡片网格（TradingView 交易面板的券商图标卡），Agent 是一句可复制的话加连上来的 Agent 列表（OpenMarket 的「连接智能体」）。
// 本机服务与行情通道的状态不在这里，在顶栏右上角的状态弹出层里（LocalServiceStatus）。
// 版式沿用设置窗（左栏 + 右面板），所以和设置、外观是同一套样子。读取日期 2026-10-18，参照见 connections/connection-view.ts。

const PAGES: readonly { id: ConnectionsPage; name: string; icon: ComponentType<{ 'aria-hidden'?: boolean }> }[] = [
  { id: 'sources', name: '行情数据源', icon: ChartCandlestick },
  { id: 'accounts', name: '交易账户', icon: Wallet },
  { id: 'agent', name: 'Agent', icon: Bot },
]

export function ConnectionsDialog({
  open,
  onOpenChange,
  page,
  connections,
  onToggle,
  agent,
  onAgent,
  controller,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 打开时先显示哪一块；不给是行情数据源。 */
  page?: ConnectionsPage
  connections: readonly string[]
  onToggle: (id: string, on: boolean) => void
  agent: AgentPref
  onAgent: (next: AgentPref) => void
  controller: ConsoleController
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="k-dlg-backdrop" />
        <Dialog.Popup
          className="k-dlg kc-settings kc-conn"
          style={{ width: 'min(800px, calc(100vw - 24px))', height: 'min(580px, calc(100dvh - 24px))' }}
        >
          <Dialog.Description className="kc-visually-hidden">
            管理行情数据源、交易账户和连到界面的 Agent，改动即时生效。
          </Dialog.Description>
          <ConnectionsBody
            initial={page ?? 'sources'}
            connections={connections}
            onToggle={onToggle}
            agent={agent}
            onAgent={onAgent}
            controller={controller}
            open={open}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

// 内容只在窗口开着时挂载：当前块、「刚连上」的基线都从每次打开重新算起。
function ConnectionsBody({
  initial,
  connections,
  onToggle,
  agent,
  onAgent,
  controller,
  open,
}: {
  initial: ConnectionsPage
  connections: readonly string[]
  onToggle: (id: string, on: boolean) => void
  agent: AgentPref
  onAgent: (next: AgentPref) => void
  controller: ConsoleController
  open: boolean
}) {
  const [current, setCurrent] = useState(initial)
  const [known] = useState<ReadonlySet<string>>(
    () => new Set(Object.keys(controller.store.state.prefs.agentPermissions.agents)),
  )
  const sources = useServiceSources()
  const service = useLocalService()
  const link = useServiceLink()
  const cards = sources.map((source) => describeSourceCard(source, connections.includes(source.id), service, link))
  const title = PAGES.find((item) => item.id === current)?.name ?? ''
  return (
    <div className="kc-settings-body">
      <nav className="kc-settings-nav" aria-label="连接分类">
        <Dialog.Title className="kc-settings-owner">连接</Dialog.Title>
        {PAGES.map(({ id, name, icon: Icon }) => (
          <button
            type="button"
            key={id}
            aria-current={id === current ? 'true' : undefined}
            onClick={() => setCurrent(id)}
          >
            <Icon aria-hidden />
            <span>{name}</span>
          </button>
        ))}
      </nav>
      <section className="kc-settings-panel" aria-label={title}>
        <header className="k-dlg-head">
          <h3 className="kc-conn-title">{title}</h3>
          {current === 'sources' && cards.length > 0 && (
            <span className="k-dlg-meta">{connectedCount(cards)} 个已连接</span>
          )}
          <Dialog.Close className="k-icon-btn" aria-label="关闭连接">
            <X />
          </Dialog.Close>
        </header>
        <div className="kc-conn-content">
          {current === 'sources' && (
            <>
              <p className="kc-conn-lead">选择要连接的行情来源。连上以后，图表、自选和盘口才有数据。</p>
              <DataSourcesPane cards={cards} service={service} link={link} onToggle={onToggle} />
              <CustomSourcesPane />
              <DatasetSourcesPane controller={controller} connections={connections} />
            </>
          )}
          {current === 'accounts' && <AccountsPane />}
          {current === 'agent' && (
            <AgentsPane controller={controller} agent={agent} onAgent={onAgent} known={known} open={open} />
          )}
        </div>
      </section>
    </div>
  )
}
