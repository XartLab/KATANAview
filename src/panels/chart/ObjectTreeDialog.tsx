// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useSyncExternalStore } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { objectTreeHandlers, type ChartObjectRow } from '../kit/drawing/chart-objects'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { ObjectTreeList } from '../kit/toolbar/ObjectTreeList'
import type { PanelContext } from '../kit/types'
import { selectedDrawingKey, selectDrawing, subscribeDrawings } from './drawings/chart-drawings'
import { drawingEntries } from './drawings/drawing-context-menu'
import { objectRows } from './object-rows'
import { timeframeLabel } from './shared'
import { drawingOps, useLiveDrawings } from './use-publish-objects'

// 对象树照 TradingView Object Tree / OpenMarket Objects：数据源 · 比较的品种 · 指标 · 绘图，各带显隐与移除，绘图另有锁定。
// 列表与动作和对象树面板共用（kit/ObjectTreeList、kit/chart-objects）；指标与比较品种走 ctx.dispatch，绘图走这张图的绘图层。

export function ObjectTreeDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  const { instance } = ctx
  const drawings = useLiveDrawings(instance.id)
  const selection = useSyncExternalStore(
    (listener) => subscribeDrawings(instance.id, listener),
    () => selectedDrawingKey(instance.id),
    () => '',
  )
  const selectedIds = selection ? selection.split(',') : []
  const picked = drawings.filter((item) => selectedIds.includes(item.id))
  const rows = objectRows(instance.symbol, timeframeLabel(ctx), instance.config.layers, drawings)
  const handlers = useMemo(
    () => ({
      ...objectTreeHandlers(ctx.dispatch, drawingOps(instance.id, ctx.settings.lockDrawings === true)),
      onSelect: (row: { id: string }, additive?: boolean) => {
        const ids = selection ? selection.split(',') : []
        if (!additive) selectDrawing(instance.id, row.id)
        else selectDrawing(instance.id, ids.includes(row.id) ? ids.filter((id) => id !== row.id) : [...ids, row.id])
      },
      // 设置窗是图表自己的对话框：这一个关掉，换那一个。
      onSettings: (row: ChartObjectRow) => {
        if (row.section === 'drawing') return ctx.openPanelDialog('drawingSettings', { id: row.id })
        onClose()
        ctx.openSettings(row.section === 'source' ? undefined : row.id)
      },
    }),
    [ctx, instance.id, selection, onClose],
  )
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`对象树`}
      meta={t`${rows.length} 项`}
      description={t`这张图上的数据源、指标和绘图。`}
      width={440}
      height={rows.length > 1 ? 520 : undefined}
      footer={<Button onClick={onClose}>{t`完成`}</Button>}
    >
      <div className="k-dlg-body">
        {picked.length > 0 && (
          <DropdownTool
            title={t`管理所选绘图`}
            label={t`已选 ${picked.length} 项`}
            entries={drawingEntries(ctx, { clicked: picked[0], selected: picked })}
          />
        )}
        <ObjectTreeList key={instance.id} rows={rows} selectedIds={selectedIds} {...handlers} />
      </div>
    </ConsoleDialog>
  )
}
