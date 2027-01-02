// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../../i18n/text'
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { useResolvedSymbol, type ResolvedSymbol } from '../kit/symbol/resolve-symbol'
import type { PanelDialogProps } from '../kit/types'
import { symbolInfoRows } from './symbol-info'

// 品种信息窗（#700）：照 TradingView 的 Symbol info 对话框（图表库 action showSymbolInfoDialog，对齐表 6.87），
// 一张两列的表：代码、名称、交易所、类型、最小变动价位、合约乘数、交易时段、时区、数据源（各行见 symbol-info.ts）。
// 从图例品种行的 i 按钮与图上右键菜单打开。品种的数据源没连上、目录还没到时只写一句空态，不摆一张「未知」的表（不画假数据）。

export function SymbolInfoDialog({ ctx, open, onClose }: PanelDialogProps) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol, ctx.instance.id)
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t`品种信息`}
      plain
      width={440}
      description={t`这个品种的代码、交易所、最小变动价位、交易时段与数据源。`}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t`关闭`}
        </Button>
      }
    >
      <div className="k-dlg-body kc-symbol-info">
        {resolved.state === 'ready' ? (
          <SymbolInfoFacts resolved={resolved} />
        ) : (
          <p className="k-help">{emptyText(resolved)}</p>
        )}
      </div>
    </ConsoleDialog>
  )
}

/**
 * 品种信息表。单独一个组件：对话框关上时弹层整个卸载（Base UI Dialog.Portal 默认不保留），每次打开、品种信息就绪时重新挂载，
 * 初始化器取到的就是这一刻数据源的「现在」（交易规则按日期分层、时区偏移按这一刻算，回放跳到冬令时再打开要写 UTC-5）。
 * 不在渲染里每次取时间。
 */
function SymbolInfoFacts({ resolved }: { resolved: Extract<ResolvedSymbol, { state: 'ready' }> }) {
  const [openedAt] = useState(() => resolved.source.now())
  return (
    <dl className="kc-facts kc-symbol-info-facts">
      {symbolInfoRows(resolved.instrument, textOf(resolved.source.name), openedAt).map((row) => (
        <div key={row.key} className="kc-symbol-info-row" data-field={row.key}>
          <dt>{row.label}</dt>
          <dd className={row.unknown ? 'is-unknown' : undefined}>
            {row.lines.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** 还没有品种信息时的那一句（跟图表空态同一套状态，resolve-symbol.ts）；在函数里取字，跟着当时的界面语言。 */
function emptyText(resolved: Exclude<ResolvedSymbol, { state: 'ready' }>): string {
  switch (resolved.state) {
    case 'idle':
      return t`未选品种。`
    case 'serviceDown':
      return t`本机服务断了，正在重连。`
    case 'offline':
      return t`品种的数据源未连接，连上后显示品种信息。`
    case 'loading':
      return t`正在读取品种目录…`
    case 'failed':
      return t`品种目录没有取到：${resolved.message}`
    case 'unknown':
      return t`数据源里没有这个品种。`
  }
}
