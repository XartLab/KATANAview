// SPDX-License-Identifier: AGPL-3.0-only
import {
  LINK_GROUPS,
  Led,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from '@katana-ui/react'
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

// 复用 common-tools.tsx 的联动组与 use-group-sync.ts 的图表价格轴，组别跟面板走，拖到别格不变。
export function DockSync({ controller, ws }: { controller: ConsoleController; ws: string }) {
  const { t } = useLingui()
  const options = useSyncOptions()
  const workspace = useSelector(controller.store, (s) => s.workspace.workspaces.find((w) => w.id === ws))
  const [error, setError] = useState('')
  if (!workspace) return null
  const items = workspace.layout.panes.flatMap((pane, i) =>
    pane.widgets
      .filter((w) => specFor(w.kind).tools?.some((tool) => tool.id === 'group'))
      .map((w) => ({ widget: w, label: i + 1 + ' · ' + (w.title || panelName(w.kind)) })),
  )
  if (!items.length) return null
  function change(id: string, action: PanelAction) {
    const result = controller.panelAction(id, action)
    setError(result.ok ? '' : result.message)
  }
  const groups = LINK_GROUPS.filter((g) => items.some(({ widget }) => widget.group === g))
  return (
    <Popover>
      <PopoverTrigger
        className={buttonClass({ variant: 'ghost', size: 'sm' })}
        aria-label={t`面板联动`}
        title={t`面板联动`}
      >
        <Link2 size={14} />
        <span className="kc-dock-caption">{t`联动`}</span>
        {groups.map((group) => (
          <Led key={group} bare group={group} label={t`联动组 ${group}`} />
        ))}
      </PopoverTrigger>
      <PopoverContent variant="menu" side="bottom" align="end" className="dock-sync" aria-label={t`面板联动设置`}>
        <strong>{t`同组切换品种`}</strong>
        <p>{t`加入已有组会跟随该组品种。账户选择不变。`}</p>
        {items.map(({ widget, label }) => (
          <div key={widget.id} className="dock-sync-row">
            <span title={widget.symbol || label}>{label}</span>
            <ToggleGroup
              size="sm"
              aria-label={t`${label} 联动组`}
              value={widget.group ?? 'off'}
              onValueChange={(value) => {
                const group = LINK_GROUPS.find((g) => g === value)
                if (group || value === 'off') change(widget.id, { type: 'group', group: group ?? null })
              }}
            >
              <ToggleGroupItem value="off">{t`独立`}</ToggleGroupItem>
              {LINK_GROUPS.map((group) => (
                <ToggleGroupItem key={group} value={group}>
                  <Led bare group={group} label={group} />
                  {group}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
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
        {items
          .filter(({ widget }) => ['chart', 'orderBook', 'dom'].includes(widget.kind) && widget.group)
          .map(({ widget, label }) => (
            <label key={widget.id}>
              {label} · {t`价格轴`}
              <Switch
                aria-label={t`${label} 价格轴`}
                checked={widget.config.settings.linkPriceAxis === true}
                onCheckedChange={(value) => change(widget.id, { type: 'set', key: 'linkPriceAxis', value })}
              />
            </label>
          ))}
        <p>{t`同组同品种的面板各自开启后同步价格范围。双列或单侧盘口独立滚动。`}</p>
        {error && <div role="alert">{error}</div>}
      </PopoverContent>
    </Popover>
  )
}
