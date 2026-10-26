// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Eye, EyeOff, Lock, LockOpen, Settings, X } from 'lucide-react'
import { IconButton } from '../../ui/IconButton'
import type { ChartObjectRow, ChartObjectSection, ObjectTreeHandlers } from './chart-objects'

// 对象树的列表（照 TradingView Object tree / OpenMarket Objects）：数据源 · 比较的品种 · 指标 · 绘图，各带显隐与移除，绘图另有锁定；
// 点一行的名字在图上选中它（只有绘图能选中）。图表的对象树对话框和对象树面板共用这一份。

const SECTIONS: readonly ChartObjectSection[] = ['source', 'compare', 'indicator', 'drawing']

export function ObjectTreeList({ rows, ...handlers }: { rows: readonly ChartObjectRow[] } & ObjectTreeHandlers) {
  const { t } = useLingui()
  const title: Record<ChartObjectSection, string> = {
    source: t`数据源`,
    compare: t`比较的品种`,
    indicator: t`指标`,
    drawing: t`绘图`,
  }
  const empty: Partial<Record<ChartObjectSection, string>> = {
    indicator: t`图上没有指标。`,
    drawing: t`图上没有绘图。`,
  }
  return (
    <div className="kc-objects">
      {SECTIONS.map((section) => {
        const items = rows.filter((row) => row.section === section)
        if (items.length === 0 && !empty[section]) return null
        return (
          <section key={section} aria-label={title[section]}>
            <div className="k-label">
              {section === 'source' ? title[section] : `${title[section]} · ${items.length}`}
            </div>
            {items.length === 0 && <p className="kc-muted">{empty[section]}</p>}
            {items.map((row) => (
              <ObjectRow key={row.id} row={row} {...handlers} />
            ))}
          </section>
        )
      })}
    </div>
  )
}

function ObjectRow({
  row,
  onHidden,
  onLocked,
  onRemove,
  onSelect,
  onSettings,
}: { row: ChartObjectRow } & ObjectTreeHandlers) {
  const { t } = useLingui()
  const source = row.section === 'source'
  const drawing = row.section === 'drawing'
  return (
    <div className={`kc-object-row${row.hidden ? ' is-hidden' : ''}`} data-object={row.id}>
      {drawing ? (
        <button type="button" className="kc-object-name" onClick={() => onSelect(row)}>
          {row.name}
        </button>
      ) : (
        <span className="kc-object-name">{row.name}</span>
      )}
      <small>{row.note}</small>
      {drawing && onSettings && (
        <IconButton label={t`设置`} onClick={() => onSettings(row)}>
          <Settings />
        </IconButton>
      )}
      {drawing && (
        <IconButton label={row.locked ? t`解锁` : t`锁定`} aria-pressed={row.locked} onClick={() => onLocked(row)}>
          {row.locked ? <Lock /> : <LockOpen />}
        </IconButton>
      )}
      {!source && (
        <IconButton label={row.hidden ? t`显示` : t`隐藏`} onClick={() => onHidden(row)}>
          {row.hidden ? <EyeOff /> : <Eye />}
        </IconButton>
      )}
      {!source && (
        <IconButton label={t`移除`} disabled={row.locked} onClick={() => onRemove(row)}>
          <X />
        </IconButton>
      )}
    </div>
  )
}
