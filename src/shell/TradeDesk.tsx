// SPDX-License-Identifier: AGPL-3.0-only
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSelector } from '@tanstack/react-store'
import { useLingui } from '@lingui/react/macro'
import {
  Button,
  ToggleGroup,
  ToggleGroupItem,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '@katana-ui/react'
import { buttonClass } from '../ui/Button'
import { gentle } from '@katana-ui/react/motion'
import {
  BookOpen,
  ChartCandlestick,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Settings2,
  Wifi,
} from 'lucide-react'
import { animate, AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { AccountBadge } from '../panels/ledger-tables/AccountBadge'
import { TradeRangeSlot } from '../panels/kit/trade-range-slot'
import { useNow } from '../ui/use-now'
import { formatTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { COMMON_CITIES, zoneHint, zoneLabel, zoneOffsetLabel, type DisplayZone } from '../time/zone'
import { openSourceIds } from '../connections/connect/connection'
import { useLocalService } from './connections/LocalServiceStatus'
import { selectedAccount } from '../panels/accounts/account-data'
import { tradableAccounts, pickTradeAccount } from '../panels/kit/order/trade-accounts'
import { readAccounts } from '../panels/ledger-tables/ledger-view'
import { useLedgerRead } from '../panels/ledger-tables/use-ledger'
import { panelName } from '../panels/registry'
import type { ConsoleWorkspace } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'
import { foldedMarket, marketPair, tradeSides, visibleFolds, type TradeFolds } from '../workspace/templates/trade-panes'
import { LastExit, TradeReview, useTradeRows } from './trade-review/TradeReview'
import '../styles/trade-desk.css'

/** 时钟跟全局显示时区走，点它就能换（照 TradingView 图下角的时钟）。 */
function DeskClock({ controller }: { controller: ConsoleController }) {
  const { t } = useLingui()
  const service = useLocalService()
  const now = useNow(1000)
  const zone = useDisplayZone()
  const zones = [...new Set<DisplayZone>(['local', 'utc', ...COMMON_CITIES.map(([city]) => city), zone])]
  return (
    <div className="kc-desk-time">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger className="kc-desk-clock" title={t`显示时区：${zoneLabel(zone, now)}`}>
          <time>{formatTime(now, false, zone)}</time>
          <span>{zoneOffsetLabel(zone, now)}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label={t`显示时区`}>
          <DropdownMenuRadioGroup value={zone} onValueChange={(next) => controller.setDisplayZone(next as DisplayZone)}>
            {zones.map((item) => (
              <DropdownMenuRadioItem key={item} value={item}>
                {item === 'local' || item === 'utc' ? zoneLabel(item, now) : zoneHint(item, now)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <span title={t`本机服务`}>
        <Wifi size={14} />
        {service.status === 'connected' ? Math.round(service.latencyMs) + ' ms' : '—'}
      </span>
    </div>
  )
}

const NO_FLAGS: readonly string[] = []

type Props = {
  workspace: ConsoleWorkspace
  controller: ConsoleController
  children: (hiddenPanes: readonly string[]) => ReactNode
}

function TradeBarSettings({ flags, save }: { flags: readonly string[]; save: (flags: readonly string[]) => void }) {
  const { t } = useLingui()
  const options = [
    ['top', t`交易栏置顶`, false],
    ['localRange', t`区间按钮跟随图表`, false],
    ['hideLast', t`显示最近平仓`, true],
    ['hideAccount', t`显示当前账户`, true],
    ['hideClock', t`显示时钟与延迟`, true],
  ] as const
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        className={`${buttonClass({ variant: 'ghost', size: 'sm' })} kc-desk-settings`}
        title={t`交易栏设置`}
        aria-label={t`交易栏设置`}
      >
        <Settings2 size={16} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={t`交易栏设置`}>
        {options.map(([key, label, inverse]) => (
          <DropdownMenuCheckboxItem
            key={key}
            checked={flags.includes(key) !== inverse}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) =>
              save(checked !== inverse ? [...flags, key] : flags.filter((item) => item !== key))
            }
          >
            {label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => save([])}>{t`恢复交易栏默认设置`}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// 与账户面板相同的查看账户选择。看别的账户的复盘不能改变票据的下单账户。
function useReviewAccount(controller: ConsoleController, workspace: ConsoleWorkspace) {
  const accounts = useLedgerRead(readAccounts)
  const picked = useSelector(controller.store, (s) => s.prefs.tradeAccount)
  const trading = useSelector(controller.execution.store, () =>
    pickTradeAccount(tradableAccounts(controller, accounts), picked),
  )
  const settings = workspace.layout.panes.flatMap((pane) => pane.widgets).find((w) => w.kind === 'accounts')
    ?.config.settings
  if (settings?.privacy) return null
  return (
    selectedAccount(
      accounts.filter((item) => item.archivedAt === null),
      settings?.account,
      trading,
    ) ?? null
  )
}

type DeskLedgerProps = {
  controller: ConsoleController
  workspace: ConsoleWorkspace
}

function TradeReviewCount({ controller, workspace }: DeskLedgerProps) {
  const account = useReviewAccount(controller, workspace)
  const rows = useTradeRows(controller.ledger, account?.id ?? null)
  return rows.length > 0 ? <span className="kc-trade-count">{rows.length}</span> : null
}

function TradeDeskLastExit({
  controller,
  workspace,
  onOpen,
}: DeskLedgerProps & { onOpen: (review: { trip?: string; account?: string }) => void }) {
  const account = useReviewAccount(controller, workspace)
  const rows = useTradeRows(controller.ledger, account?.id ?? null)
  const latest = rows[0]
  if (!latest) return null
  return <LastExit row={latest} onOpen={(trip) => onOpen({ trip, account: account?.id })} />
}

function TradeDeskAccount({ controller, workspace }: DeskLedgerProps) {
  const account = useReviewAccount(controller, workspace)
  if (!account) return null
  return (
    <span className="kc-trade-account">
      <span>{account.name}</span>
      <AccountBadge source={account.source} stale={account.venue?.link === 'disconnected'} always />
    </span>
  )
}

function TradeReviewScene({
  controller,
  workspace,
  review,
  onReturn,
}: DeskLedgerProps & { review: { trip?: string; account?: string }; onReturn: () => void }) {
  const account = useReviewAccount(controller, workspace)
  const rows = useTradeRows(controller.ledger, account?.id ?? null)
  const connected = useSelector(controller.store, (s) => s.prefs.connections)
  const connections = useMemo(() => openSourceIds(connected), [connected])
  return (
    <TradeReview
      key={account?.id}
      ledger={controller.ledger}
      rows={rows}
      accountName={account?.name ?? null}
      connections={connections}
      trip={review.account === account?.id ? review.trip : undefined}
      onReturn={onReturn}
    />
  )
}

/** #3033 沿用交易白板 Journey 的场景切换。画布常驻，保持图表缩放、草稿和实时订阅。 */
export function TradeDesk({ workspace, controller, children }: Props) {
  const { t } = useLingui()
  const id = useId()
  const bar = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const previous = useRef(workspace.layout.panes)
  // 白板的 Scene 常驻，工作台则卸载旧页签。只对切入的内容做同方向进场，避免旧票据、旧订阅同时存在。
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = workspace.layout.panes
    for (const pane of workspace.layout.panes) {
      const old = before.find((item) => item.id === pane.id)
      if (!old || old.activeWidgetIndex === pane.activeWidgetIndex) continue
      const current = pane.widgets[pane.activeWidgetIndex]
      if (!current || old.widgets[pane.activeWidgetIndex]?.id !== current.id) continue
      const body = stage.current?.querySelector<HTMLElement>(`[data-pane-id="${CSS.escape(pane.id)}"] .kc-pane-content`)
      if (body) {
        const start = pane.activeWidgetIndex > old.activeWidgetIndex ? '8%' : '-8%'
        const slide = animate(body, { x: [start, '0%'], opacity: [0.6, 1] }, gentle)
        void slide.then(() => {
          body.style.transform = ''
          body.style.opacity = ''
        })
      }
    }
  }, [workspace.layout.panes])
  const [review, setReview] = useState<{ trip?: string; account?: string } | null>(null)
  const [collapsed, setCollapsed] = useState<TradeFolds>({ left: null, right: null })
  const flags = useSelector(controller.store, (state) => state.prefs.tradeBars?.[workspace.id]) ?? NO_FLAGS
  const pair = marketPair(workspace.layout)
  const [rangeSlot, setRangeSlot] = useState<HTMLDivElement | null>(null)
  const singleChart =
    workspace.layout.panes.filter((p) => p.widgets[p.activeWidgetIndex]?.kind === 'chart').length === 1
  const sides = tradeSides(workspace.layout)
  const folded = !sides.left.length && foldedMarket(workspace.layout)
  const missing =
    pair &&
    (['watchlist', 'orderBook'] as const).find(
      (kind) => !workspace.layout.panes.some((pane) => pane.widgets.some((w) => w.kind === kind)),
    )
  const { focusedPaneId, maximizedPaneId } = workspace.layout
  const folds = visibleFolds(collapsed, sides, focusedPaneId)
  if (folds !== collapsed) setCollapsed(folds)
  const hidden = [...(folds.left?.ids ?? []), ...(folds.right?.ids ?? [])]
  const toggle = (side: keyof TradeFolds) => {
    const ids = sides[side]
    const fold = folds[side]
    const restore = ids.includes(focusedPaneId) ? focusedPaneId : null
    const focus = fold ? fold.restore : restore && sides.chart
    if (focus) controller.focusPane(workspace.id, focus)
    setCollapsed({ ...folds, [side]: fold ? null : { ids, restore } })
  }
  const leftLabel =
    pair || folded
      ? folds.left || folded
        ? t`展开自选与盘口`
        : t`收起自选与盘口`
      : folds.left
        ? t`展开左栏`
        : t`收起左栏`
  const rightLabel = folds.right ? t`展开右栏` : t`收起右栏`
  const back = () => {
    setReview(null)
    bar.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }
  return (
    <LayoutGroup id={id}>
      <div
        className="kc-trade-desk"
        onKeyDown={(event) => {
          if (review && event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault()
            event.stopPropagation()
            back()
          }
        }}
      >
        <footer className="kc-trade-scenes" data-top={flags.includes('top') || undefined}>
          {!maximizedPaneId && (sides.left.length > 0 || sides.right.length > 0 || folded) && (
            <div className="kc-desk-sides">
              {(sides.left.length > 0 || folded) && (
                <Button
                  variant="icon"
                  size="icon"
                  title={leftLabel}
                  aria-label={leftLabel}
                  aria-expanded={!folds.left && !folded}
                  disabled={!!review}
                  onClick={() => (folded ? controller.unfoldMarket(workspace.id) : toggle('left'))}
                >
                  {folds.left || folded ? <PanelLeftOpen /> : <PanelLeftClose />}
                </Button>
              )}
              {sides.right.length > 0 && (
                <Button
                  variant="icon"
                  size="icon"
                  title={rightLabel}
                  aria-label={rightLabel}
                  aria-expanded={!folds.right}
                  disabled={!!review}
                  onClick={() => toggle('right')}
                >
                  {folds.right ? <PanelRightOpen /> : <PanelRightClose />}
                </Button>
              )}
            </div>
          )}
          <div ref={bar}>
            <ToggleGroup
              size="sm"
              aria-label={t`交易场景`}
              value={review ? 'review' : 'trading'}
              onValueChange={(value) => setReview(value === 'review' ? {} : null)}
            >
              <ToggleGroupItem value="trading">
                <span className="kc-trade-switch">
                  <ChartCandlestick size={15} />
                  {t`交易台`}
                </span>
              </ToggleGroupItem>
              <ToggleGroupItem value="review">
                <span className="kc-trade-switch">
                  <BookOpen size={15} />
                  {t`交易复盘`}
                  <TradeReviewCount controller={controller} workspace={workspace} />
                </span>
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {pair && missing && !review && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                controller.addWidget(workspace.id, pair.side, missing)
              }}
            >
              <Plus size={15} />
              {panelName(missing)}
            </Button>
          )}
          {!review && !flags.includes('hideLast') && (
            <TradeDeskLastExit controller={controller} workspace={workspace} onOpen={setReview} />
          )}
          {!flags.includes('hideAccount') && <TradeDeskAccount controller={controller} workspace={workspace} />}
          <div className="kc-desk-range" ref={setRangeSlot} hidden={!!review} />
          {!flags.includes('hideClock') && <DeskClock controller={controller} />}
          <TradeBarSettings flags={flags} save={(next) => controller.setTradeBar(workspace.id, next)} />
        </footer>
        <div ref={stage} className="kc-trade-stage">
          <motion.div
            className="kc-trade-scene"
            inert={!!review}
            initial={false}
            transition={gentle}
            animate={{ opacity: review ? 0 : 1, x: review ? '-8%' : '0%' }}
          >
            <TradeRangeSlot value={singleChart && !flags.includes('localRange') ? rangeSlot : null}>
              {children(hidden)}
            </TradeRangeSlot>
          </motion.div>
          <div inert={!review}>
            <AnimatePresence initial={false}>
              {review && (
                <motion.div
                  key="review"
                  className="kc-trade-scene"
                  initial={{ opacity: 0, x: '8%' }}
                  animate={{ opacity: 1, x: '0%' }}
                  exit={{ opacity: 0, x: '8%' }}
                  transition={gentle}
                >
                  <TradeReviewScene controller={controller} workspace={workspace} review={review} onReturn={back} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </LayoutGroup>
  )
}
