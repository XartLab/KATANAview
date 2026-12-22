// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { Toggle } from '../../ui/Toggle'
import { usePanelHost } from '../kit/host'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { GroupingTool } from '../kit/toolbar/GroupingTool'
import { resolveColumns } from '../kit/config'
import type { PanelContext } from '../kit/types'
import { BookSources } from './BookSources'
import { bookCenters } from './book-commands'
import { columnSets, domContext, type BookViews } from './book-views'

export function BookSettings({ ctx, tab, views }: { ctx: PanelContext; tab: string; views: BookViews }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const { settings, instance } = ctx
  const resolved = useResolvedSymbol(instance.symbol)
  const chart = useSelector(host.store, (state) => {
    const all =
      state.workspace.workspaces.find((w) => w.id === ctx.workspaceId)?.layout.panes.flatMap((p) => p.widgets) ?? []
    return (
      all.find((w) => w.kind === 'chart' && w.group !== null && w.group === instance.group) ??
      all.find((w) => w.kind === 'chart' && w.group !== null)
    )
  })
  const linked = !!chart && instance.group === chart.group
  const dom = settings.view === 'dom'
  const center = () => {
    if (settings.view === 'book') {
      bookCenters.get(instance.id)?.()
      return
    }
    const target = dom ? views.dom : views.delta
    const command = target.tools
      ?.find((tool) => tool.id === 'center')
      ?.menu?.(dom ? domContext(ctx, views.dom) : { ...ctx, spec: views.delta })
    if (command?.type === 'item') command.onSelect()
  }
  const apply = (id: keyof typeof columnSets) => ctx.dispatch({ type: 'template', op: 'preset', name: 'DOM / ' + id })
  const columns = resolveColumns(ctx.spec.columns, instance.config.columns)
  const visible = columns.filter((c) => c.id.startsWith('dom_') && c.visible).map((c) => c.id.slice(4))
  const anchor = Number(settings.dom_vapAnchor)
  const contract =
    resolved.state === 'ready' && resolved.instrument.category === 'futures' && resolved.instrument.product === 'future'
  const names = { classic: t`经典`, compact: t`紧凑`, l3Focus: t`L3 优先`, full: t`完整`, signals: t`信号` }
  if (tab === 'columns' && dom)
    return (
      <div className="kc-book-options">
        <div className="kc-field">
          <span className="kc-field-name">{t`总量列`}</span>
          <Toggle
            label={t`总量列`}
            checked={visible.includes('total')}
            onChange={(value) => ctx.dispatch({ type: 'column', id: 'dom_total', visible: value })}
          />
        </div>
        <span className="kc-field-hint">{t`列预设只调整 DOM，保留订单簿列宽和顺序。`}</span>
        <div className="kc-book-option-buttons">
          {(Object.keys(columnSets) as (keyof typeof columnSets)[]).map((id) => (
            <Button
              type="button"
              key={id}
              size="sm"
              aria-pressed={visible.join() === columnSets[id].join()}
              onClick={() => apply(id)}
            >
              {names[id]}
            </Button>
          ))}
        </div>
      </div>
    )
  if (tab === 'signals')
    return (
      <div className="kc-book-options">
        <span className="kc-field-hint">{t`标记显示在侦测列。挂撤、近期成交和时段分布可在列设置分别打开。`}</span>
        <div className="kc-book-option-buttons">
          <Button size="sm" onClick={() => apply('signals')}>{t`显示信号列`}</Button>
          <Button
            size="sm"
            disabled={resolved.state !== 'ready' || !settings.dom_sessionVap}
            onClick={() => {
              if (resolved.state === 'ready')
                ctx.dispatch({ type: 'set', key: 'dom_vapAnchor', value: resolved.source.now() })
            }}
          >{t`从现在锚定`}</Button>
          <Button
            size="sm"
            disabled={!anchor}
            onClick={() => ctx.dispatch({ type: 'set', key: 'dom_vapAnchor', value: 0 })}
          >{t`恢复时段`}</Button>
        </div>
        {anchor > 0 && (
          <span className="kc-field-hint">
            {t`锚定于`} {new Date(anchor).toLocaleTimeString()}
          </span>
        )}
      </div>
    )
  if (tab === 'l3')
    return (
      <div className="kc-book-options">
        <strong>{t`当前行情没有逐单队列`}</strong>
        <p className="kc-field-hint">{t`以下项目需要交易所逐单标识、排队次序与事件时间。聚合深度只能提供价位和总量。`}</p>
        {[
          [t`逐单统计`, t`每档订单数、订单年龄、最大挂量与排队位置`],
          [t`强价位`, t`最少订单数、最小挂单年龄、持续秒数、异常倍数、每侧标记上限`],
          [t`订单事件`, t`最低置信度、图表徽标、水平线、线和数量、圆点、事件历史`],
          [t`MBO 队列`, t`按挂量或年龄着色、每档色块上限、队列展开与订单明细`],
        ].map(([title, detail]) => (
          <div className="kc-book-capability" key={title}>
            <span>{title}</span>
            <span className="kc-field-hint">{detail}</span>
          </div>
        ))}
      </div>
    )
  if (!['display', 'delta', 'dom'].includes(tab)) return null
  return (
    <div className="kc-book-options">
      <div className="kc-field">
        <span className="kc-field-label">
          <span className="kc-field-name">{t`与主图同步`}</span>
          {!chart && <span className="kc-field-hint">{t`请先给图表选择联动组`}</span>}
        </span>
        <Toggle
          label={t`与主图同步`}
          checked={linked}
          disabled={!chart}
          onChange={(value) => ctx.dispatch({ type: 'group', group: value && chart ? chart.group : null })}
        />
      </div>
      <div className="kc-field">
        <span className="kc-field-name">{t`滚动到中间`}</span>
        <Button size="sm" disabled={resolved.state !== 'ready'} onClick={center}>{t`回中`}</Button>
      </div>
      <div className="kc-field">
        <span className="kc-field-name">{t`价位合并`}</span>
        <GroupingTool ctx={ctx} />
      </div>
      <div className="kc-field">
        <span className="kc-field-name">{t`数量单位`}</span>
        {contract ? (
          <span className="kc-field-hint">{t`按合约张数显示`}</span>
        ) : (
          <Segmented
            size="sm"
            label={t`数量单位`}
            value={String(settings.units)}
            options={[
              ['base', resolved.state === 'ready' ? resolved.instrument.base : t`数量`],
              ['usd', resolved.state === 'ready' ? resolved.instrument.quote || t`金额` : t`金额`],
            ]}
            onValue={(value) => ctx.dispatch({ type: 'set', key: 'units', value })}
          />
        )}
      </div>
      <BookSources ctx={ctx} />
    </div>
  )
}
