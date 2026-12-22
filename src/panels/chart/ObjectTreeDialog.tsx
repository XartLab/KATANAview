// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { objectTreeHandlers } from '../kit/drawing/chart-objects'
import { ObjectTreeList } from '../kit/toolbar/ObjectTreeList'
import type { PanelContext } from '../kit/types'
import { objectRows } from './object-rows'
import { timeframeLabel } from './shared'
import { drawingOps, useLiveDrawings } from './use-publish-objects'

// 对象树照 TradingView Object Tree / OpenMarket Objects：数据源 · 比较的品种 · 指标 · 绘图，各带显隐与移除，绘图另有锁定。
// 列表与动作和对象树面板共用（kit/ObjectTreeList、kit/chart-objects）；指标与比较品种走 ctx.dispatch，绘图走这张图的绘图层。

export function ObjectTreeDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  const { instance } = ctx
  const drawings = useLiveDrawings(instance.id)
  const rows = objectRows(instance.symbol, timeframeLabel(ctx), instance.config.layers, drawings)
  const handlers = useMemo(
    () => ({
      ...objectTreeHandlers(ctx.dispatch, drawingOps(instance.id, ctx.settings.lockDrawings === true)),
      // 设置窗是图表自己的对话框：这一个关掉，换那一个。
      onSettings: (row: { id: string }) => ctx.openPanelDialog('drawingSettings', { id: row.id }),
    }),
    [ctx, instance.id],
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
      height={520}
      footer={<Button onClick={onClose}>{t`完成`}</Button>}
    >
      <div className="k-dlg-body">
        <ObjectTreeList rows={rows} {...handlers} />
      </div>
    </ConsoleDialog>
  )
}
