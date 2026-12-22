// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type ReactNode } from 'react'
import { useSelector } from '@tanstack/react-store'
import { Tabs, TabsList, TabsTrigger, TabsContent, Button, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { messageText } from '@katanaview/ledger'
import { readAccounts } from '../../src/panels/ledger-tables/ledger-view'
import { AccountSection } from '../../src/panels/loss-limits/AccountSection'
import type { ConsoleController } from '../../src/workspace/store'
import type { BoardBook } from './book'
import { Review } from './Review'

const tabs = [
  ['positions', '仓位'],
  ['orders', '当前委托'],
  ['history', '全部委托'],
  ['fills', '成交'],
  ['journal', '交易日志'],
  ['assets', '资产'],
  ['risk', '风险管理'],
]
export function AccountPlan({
  controller,
  book,
  children,
}: {
  controller: ConsoleController
  book: BoardBook
  children: ReactNode
}) {
  const widget = useSelector(controller.store, (s) => s.workspace.workspaces[0].layout.panes[0].widgets[0])

  const [overlay, show] = useState('')
  const [summary, setSummary] = useState('none')
  const [notice, tell] = useState('')
  if (!widget) return <a href="?solo=account-plan">重新打开账户对照</a>
  const cfg = widget.config.settings
  const selected = book.accounts.find((a) => a.id === cfg.account) ?? book.accounts[0]
  const active =
    overlay || (cfg.accountTab === 'orders' && cfg.orderHistory ? 'history' : String(cfg.accountTab || 'positions'))
  const set = (key: string, value: string | boolean) => {
    const result = controller.panelAction(widget.id, { type: 'set', key, value })
    if (!result.ok) tell(result.message ?? '该面板暂不支持此操作')
  }
  function switchTab(id: string) {
    tell('')
    if (id === 'risk' || id === 'assets') {
      show(id)
      return
    }
    show('')
    if (id === 'orders' || id === 'history') set('orderHistory', id === 'history')
    set('accountTab', id === 'history' ? 'orders' : id)
  }
  const full = overlay === 'risk' ? book.gateway.risk.view(selected.id) : null
  // 与 packages/service/src/trading/ops.ts 的 watchRisk 保持相同的日内损益口径。
  const risk = full && {
    ...full,
    evaluation: {
      statuses: full.evaluation.statuses.map((s) => ({ ...s, note: s.note ? messageText(s.note) : null })),
      incomplete: full.evaluation.incomplete,
      today: {
        pnl: full.evaluation.pnl.total.toFixed(),
        tradeCount: full.evaluation.tradeCount,
        missingPrices: full.evaluation.pnl.missingPrices,
        otherCurrency: full.evaluation.pnl.otherCurrency,
      },
    },
  }
  const account = readAccounts(book.ledger).find((a) => a.id === selected.id)
  const hint = () => tell('此处只预览选中账户的风险和限额，不会写入风控规则。')
  return (
    <Review
      mode="account"
      before={children}
      extra={
        <ToggleGroup
          size="sm"
          aria-label="权益显示"
          value={summary}
          onValueChange={(v) => {
            if (v) {
              show('')
              setSummary(v)
            }
          }}
        >
          {Object.entries({ none: '收起权益', line: '一行', cards: '完整卡片' }).map(([id, name]) => (
            <ToggleGroupItem key={id} value={id}>
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
      after={
        <Tabs className="kr-views" value={active} onValueChange={switchTab}>
          <div className="kr-strip" aria-label="账户与交易视图">
            <TabsList className="kr-tabs" variant="line" aria-label="提案明细">
              {tabs.map(([id, name]) => (
                <TabsTrigger key={id} value={id}>
                  {name}
                </TabsTrigger>
              ))}
            </TabsList>
            <ToggleGroup
              size="sm"
              aria-label="查看模拟账户"
              value={selected.id}
              onValueChange={(v) => {
                if (v) {
                  tell('')
                  set('account', v)
                }
              }}
            >
              {book.accounts.map((a) => (
                <ToggleGroupItem key={a.id} value={a.id}>
                  {a.name}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <TabsContent className="kr-content" value={active}>
            {notice && (
              <div role="status" className="kr-note">
                {notice}
              </div>
            )}
            {overlay === 'risk' ? (
              <div className="kr-risk">
                <div className="kr-note">
                  仅看 {selected.name} 的日内限额和使用情况。全局交易锁与跨账户监控留在风险看板。
                </div>
                {risk && account ? (
                  <AccountSection
                    account={account}
                    view={risk}
                    now={Date.now()}
                    onAdd={hint}
                    onDelete={hint}
                    onEdit={hint}
                    onPending={hint}
                  />
                ) : (
                  <p>该账户当前没有风险视图。</p>
                )}
              </div>
            ) : (
              <div className="kr-live" data-summary={overlay || summary}>
                {children}
              </div>
            )}
          </TabsContent>
        </Tabs>
      }
      foot={(expand) => (
        <>
          <Button
            size="sm"
            onClick={() => {
              expand()
              setSummary('none')
              switchTab('journal')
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
