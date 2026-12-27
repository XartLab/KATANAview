// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MenuItemLabel,
} from '@katana-ui/react'
import { reportStats } from '@katanaview/market/backtest-stats'
import { Eye, EyeOff, ChevronDown, Info, Settings2, Ellipsis } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatDate } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { IconButton, iconButtonClass } from '../../ui/IconButton'
import { Button } from '../../ui/Button'
import { percent } from '../kit/number-text'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { PanelInstance } from '../kit/types'
import { usePanelHost } from '../kit/host'
import { changeTesterView, useTesterView } from '../kit/order/tester-view'
import { Spark } from './TesterPerformance'

export type ReportTool = 'exits' | 'monteCarlo' | 'monthly'

function useReportTools(): [ReportTool, string][] {
  const { t } = useLingui()
  return [
    ['exits', t`止损止盈试算`],
    ['monteCarlo', t`蒙特卡洛`],
    ['monthly', t`月度收益`],
  ]
}

export function PreviewTools({ open }: { open: (tool: ReportTool) => void }) {
  const { t } = useLingui()
  const tools = useReportTools()
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className={iconButtonClass()} aria-label={t`这一组的策略菜单`}>
        <Ellipsis size={14} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {tools.map(([tool, label]) => (
          <DropdownMenuItem key={tool} onSelect={() => open(tool)}>
            <MenuItemLabel>{label}</MenuItemLabel>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function TesterHeader({
  runs,
  charts,
  run,
  select,
  collapse,
  details,
  toggleDetails,
  compare,
  canCompare,
  comparing,
  openCosts,
  openTool,
}: {
  runs: StrategyRun[]
  charts: PanelInstance[]
  run: StrategyRun
  select: (key: string) => void
  collapse: (value: boolean) => void
  details: boolean
  toggleDetails: () => void
  compare: () => void
  comparing: boolean
  canCompare: boolean
  openCosts: () => void
  openTool: (tool: ReportTool | 'optimize') => void
}) {
  const { t, i18n } = useLingui()
  const tools = useReportTools()
  const zone = useDisplayZone()
  const host = usePanelHost()
  const [menu, setMenu] = useState<string | null>(null)
  const [left, setLeft] = useState(0)
  const { markers = {} } = useTesterView(run.chartId)
  const current = markers[run.layerId] ?? { hidden: false, style: 'arrow' }
  const end = run.times.at(-1)
  const settings = () => host.panelAction(run.chartId, { type: 'settings', target: run.layerId })
  useEffect(() => {
    changeTesterView(run.chartId, { comparing })
    return () => changeTesterView(run.chartId, { comparing: false, hover: undefined, projection: undefined })
  }, [run.chartId, comparing])
  useEffect(() => {
    if (!menu) return
    const close = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest('.kc-tester-menu,.kc-tester-more'))) setMenu(null)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menu])
  return (
    <div
      className="kc-tester-head"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setMenu(null)
      }}
    >
      <div className="kc-tester-tabs">
        {runs.map((item) => {
          const layer = charts.find((c) => c.id === item.chartId)?.config.layers.find((l) => l.id === item.layerId)
          const name = item.titleMessage ? i18n._(item.titleMessage) : item.title
          const stats =
            item.status.kind === 'done' && item.initialCapital > 0
              ? reportStats(item.status.result.trades, item.status.result.equity, item.initialCapital)
              : null
          return (
            <div key={item.key} data-active={run.key === item.key}>
              <button type="button" aria-pressed={run.key === item.key} title={name} onClick={() => select(item.key)}>
                <strong>{name}</strong> <span>{percent(stats?.totalReturn ?? null)}</span>
              </button>
              <IconButton
                label={layer?.hidden ? t`显示策略` : t`隐藏策略`}
                onClick={() =>
                  host.panelAction(item.chartId, { type: 'layer', id: item.layerId, hidden: !layer?.hidden })
                }
              >
                {layer?.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
              </IconButton>
              <span className="kc-tester-more">
                <IconButton
                  label={t`策略菜单`}
                  aria-expanded={menu === item.key}
                  onClick={(event) => {
                    const head = event.currentTarget.closest('.kc-tester-head')!
                    setLeft(
                      Math.max(
                        8,
                        event.currentTarget.getBoundingClientRect().right - head.getBoundingClientRect().left - 145,
                      ),
                    )
                    select(item.key)
                    setMenu(menu === item.key ? null : item.key)
                  }}
                >
                  <Ellipsis size={14} />
                </IconButton>
              </span>
            </div>
          )
        })}
      </div>
      {menu === run.key && (
        <div className="kc-tester-menu" role="menu" style={{ left }} onClick={() => setMenu(null)}>
          <button role="menuitem" type="button" onClick={settings}>{t`打开设置`}</button>
          <button role="menuitem" type="button" onClick={openCosts}>{t`本金与成本`}</button>
          <button role="menuitem" type="button" onClick={() => openTool('optimize')}>{t`参数优化`}</button>
          {tools.map(([tool, label]) => (
            <button key={tool} role="menuitem" type="button" onClick={() => openTool(tool)}>
              {label}
            </button>
          ))}
          <button
            role="menuitem"
            type="button"
            onClick={() =>
              changeTesterView(run.chartId, {
                markers: { ...markers, [run.layerId]: { ...current, hidden: !current.hidden } },
              })
            }
          >
            {current.hidden ? t`显示标记` : t`隐藏标记`}
          </button>
          <small>{t`标记样式`}</small>
          {(
            [
              ['arrow', t`箭头`],
              ['bubble', t`圆点`],
              ['badge', t`方块`],
            ] as const
          ).map(([style, name]) => (
            <button
              key={style}
              role="menuitemradio"
              aria-checked={style === current.style}
              type="button"
              onClick={() =>
                changeTesterView(run.chartId, { markers: { ...markers, [run.layerId]: { ...current, style } } })
              }
            >
              {name}
            </button>
          ))}
          <button
            role="menuitem"
            type="button"
            onClick={() => host.panelAction(run.chartId, { type: 'layer', id: run.layerId, remove: true })}
          >{t`从图表移除`}</button>
        </div>
      )}
      <Button size="sm" disabled={!canCompare} aria-pressed={comparing} onClick={compare}>{t`对比`}</Button>
      <span>{end == null ? '—' : t`${run.times.length} 根 · 截至 ${formatDate(end, zone)}`}</span>
      <IconButton label={t`运行详情`} aria-expanded={details} onClick={toggleDetails}>
        <Info size={14} />
      </IconButton>
      <IconButton label={t`策略设置`} onClick={settings}>
        <Settings2 size={14} />
      </IconButton>
      <IconButton label={t`收起回测`} onClick={() => collapse(true)}>
        <ChevronDown size={14} />
      </IconButton>
    </div>
  )
}
export function TesterStrip({ run, expand }: { run: StrategyRun; expand: () => void }) {
  const { t, i18n } = useLingui()
  const r = run.status.kind === 'done' ? run.status.result : null
  const s = r ? reportStats(r.trades, r.equity, run.initialCapital) : null
  return (
    <button type="button" className="kc-tester-strip" onClick={expand}>
      <strong>{run.titleMessage ? i18n._(run.titleMessage) : run.title}</strong>
      {r && <Spark values={r.equity} />}
      <span>
        {t`净利`} {percent(s?.totalReturn ?? null)}
      </span>
      <span>
        {t`胜率`} {percent(s?.winRate ?? null)}
      </span>
      <span>
        {t`回撤`} {percent(s?.maxDrawdownPct ?? null)}
      </span>
      <span>
        {t`笔数`} {s?.count ?? '—'}
      </span>
    </button>
  )
}
