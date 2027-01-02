// SPDX-License-Identifier: AGPL-3.0-only
import {
  LINK_GROUPS,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from '@katana-ui/react'
import { LinkMark } from '../../ui/LinkMark'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Link2 } from 'lucide-react'
import { useState } from 'react'
import { panelName, specFor } from '../../panels/registry'
import type { PanelAction } from '../../panels/kit/types'
import { buttonClass } from '../../ui/Button'
import type { ConsoleController } from '../../workspace/store'
import './dock-sync.css'

function useSyncOptions() {
  const { t } = useLingui()
  return [
    ['interval', t`周期`],
    ['crosshair', t`十字线`],
    ['time', t`时间范围`],
    ['tradeDate', t`交易日`],
    ['sector', t`板块`],
  ] as const
}

// 同一入口选择同步项，参考 TradingView（2026-12-24）：https://www.tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout/
export function DockSync({ controller, ws }: { controller: ConsoleController; ws: string }) {
  const { t } = useLingui()
  const options = useSyncOptions()
  const workspace = useSelector(controller.store, (s) => s.workspace.workspaces.find((w) => w.id === ws))
  const [error, setError] = useState('')
  if (!workspace) return null
  const { panes, focusedPaneId, maximizedPaneId } = workspace.layout
  const tabs = panes.flatMap((pane, i) =>
    pane.widgets.map((widget, index) => ({
      widget,
      paneId: pane.id,
      index,
      focused: pane.id === focusedPaneId && pane.activeWidgetIndex === index,
      label: `${i + 1}.${index + 1} · ${widget.title || panelName(widget.kind)}`,
      symbol: widget.symbol || t`未选品种`,
    })),
  )
  const items = tabs.filter(({ widget }) => specFor(widget.kind).tools?.some((tool) => tool.id === 'group'))
  if (!items.length) return null
  function change(id: string, action: PanelAction) {
    const result = controller.panelAction(id, action)
    setError(result.ok ? '' : result.message)
  }
  // 对齐 setWidgetGroup，目标品种取工作区中该组第一个面板，含未提供分组工具的页签。
  const groups = LINK_GROUPS.flatMap((group) => {
    const leader = tabs.find(({ widget }) => widget.group === group)
    return leader ? [{ group, symbol: leader.symbol }] : []
  })
  return (
    <Popover>
      <PopoverTrigger
        className={buttonClass({ variant: 'ghost', size: 'sm' })}
        aria-label={t`面板联动`}
        title={t`面板联动`}
      >
        <Link2 size={14} />
        <span className="kc-dock-caption">{t`联动`}</span>
        {groups.map(({ group }) => (
          <b key={group} role="img" className="kc-link-mark" data-group={group} aria-label={t`联动组 ${group}`}>
            {group}
          </b>
        ))}
      </PopoverTrigger>
      {/* 触发器本身就在固定顶栏内，不能按被顶栏挡住的滚动内容处理。 */}
      <PopoverContent
        appearance={{ variant: 'menu' }}
        side="bottom"
        align="end"
        hideWhenDetached={false}
        className="dock-sync"
        aria-label={t`面板联动设置`}
      >
        <strong>{t`同组切换品种`}</strong>
        {groups.length > 0 && (
          <div className="dock-sync-groups">
            {groups.map(({ group, symbol }) => (
              <span key={group}>
                <LinkMark group={group} label={group} />
                {group} {symbol} ·{' '}
                {tabs
                  .filter((m) => m.widget.group === group)
                  .map((m) => m.label)
                  .join(' / ')}
              </span>
            ))}
          </div>
        )}
        <p>{t`点名称定位面板。加入已有组会跟随该组品种，账户选择不变。`}</p>
        {items.map(({ widget, paneId, index, focused, label, symbol }) => (
          <div key={widget.id} className="dock-sync-row">
            <PopoverClose
              className={buttonClass({ variant: 'ghost', size: 'sm', className: 'dock-sync-target' })}
              aria-label={t`定位到 ${label} ${symbol}`}
              aria-current={focused || undefined}
              onClick={() => {
                if (maximizedPaneId !== null) controller.maximizePane(ws, maximizedPaneId)
                controller.selectWidgetTab(ws, paneId, index)
              }}
            >
              <span>{label}</span>
              <span className="dock-sync-symbol">{symbol}</span>
              {focused && <span>{t`当前`}</span>}
            </PopoverClose>
            <ToggleGroup
              size="sm"
              aria-label={t`${label} ${symbol} 联动组`}
              value={widget.group ?? 'off'}
              onValueChange={(value) => {
                const group = LINK_GROUPS.find((g) => g === value)
                if (group || value === 'off') change(widget.id, { type: 'group', group: group ?? null })
              }}
            >
              <ToggleGroupItem value="off">{t`独立`}</ToggleGroupItem>
              {LINK_GROUPS.map((group) => (
                <ToggleGroupItem
                  key={group}
                  value={group}
                  title={groups.find((target) => target.group === group)?.symbol}
                >
                  <LinkMark group={group} label={group} />
                  {group}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {widget.group && ['chart', 'orderBook', 'dom'].includes(widget.kind) && (
              <label>
                {t`价格轴`}
                <Switch
                  aria-label={t`${label} ${symbol} 价格轴`}
                  checked={widget.config.settings.linkPriceAxis === true}
                  onCheckedChange={(value) => change(widget.id, { type: 'set', key: 'linkPriceAxis', value })}
                />
              </label>
            )}
          </div>
        ))}
        <strong>{t`组内同步`}</strong>
        <div className="dock-sync-options">
          {options.map(([flag, name]) => (
            <label key={flag}>
              {name}
              <Switch
                aria-label={name}
                checked={workspace.sync[flag]}
                onCheckedChange={(value) => change(items[0].widget.id, { type: 'sync', flag, value })}
              />
            </label>
          ))}
        </div>
        <p>{t`同组同品种的面板各自开启后同步价格范围；双列或单侧盘口独立滚动`}</p>
        {error && <div role="alert">{error}</div>}
      </PopoverContent>
    </Popover>
  )
}
