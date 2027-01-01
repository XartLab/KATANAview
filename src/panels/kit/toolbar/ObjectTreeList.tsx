// SPDX-License-Identifier: AGPL-3.0-only
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Eye, EyeOff, Folder, Lock, LockOpen, Pencil, Settings, Ungroup, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { TextInput } from '../../../ui/TextInput'
import type { ChartObjectRow, ChartObjectSection, ObjectTreeHandlers } from '../drawing/chart-objects'

// 对象树的列表（照 TradingView Object tree / OpenMarket Objects）：数据源 · 比较的品种 · 指标 · 绘图，各带显隐与移除，绘图另有锁定；
// 点一行的名字在图上选中它（只有绘图能选中）。图表的对象树对话框和对象树面板共用这一份。
// 绘图分组（照 TradingView 对象树的 Group，#896）：组在它第一个组员的位置画一行组名，组员缩进排在下面；组名一行能整组选中、
// 改名、显隐、锁定、解散、删除。

// TradingView Object Tree（2027-01-01 查阅）：https://www.tradingview.com/charting-library-docs/latest/ui_elements/object-tree/

export function ObjectTreeList({ rows, ...handlers }: { rows: readonly ChartObjectRow[] } & ObjectTreeHandlers) {
  const { t } = useLingui()
  const title: Record<ChartObjectSection, string> = {
    source: t`数据源`,
    compare: t`比较的品种`,
    indicator: t`指标`,
    drawing: t`绘图`,
  }
  const panes = [undefined, ...new Set(rows.flatMap((row) => (row.paneId ? [row.paneId] : [])))]
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const matches = rows.filter((row) =>
    [row.name, row.note, row.group, title[row.section]].some((text) => text?.toLowerCase().includes(term)),
  )
  // 组操作作用于整组；搜索命中组员时也展示其余成员，避免误删看不见的对象。
  const groups = new Set(matches.flatMap((row) => (row.group ? [row.group] : [])))
  const filtered = term ? rows.filter((row) => matches.includes(row) || (row.group && groups.has(row.group))) : rows
  return (
    <div className="kc-objects">
      {(rows.some((row) => row.section !== 'source') || query) && (
        <TextInput
          type="search"
          size="sm"
          aria-label={t`搜索对象`}
          placeholder={t`搜索名称、分组或类型`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {term && !filtered.length && <p className="kc-muted">{t`没有匹配的对象`}</p>}
      {panes.map((paneId, index) => {
        const items = filtered.filter((row) => row.paneId === paneId)
        if (!items.length) return null
        const drawings = items.filter((row) => row.section === 'drawing')
        const heading = paneId === undefined ? t`主图` : t`副图 ${index}`
        return (
          <Collapsible key={JSON.stringify([paneId, Boolean(term)])} defaultOpen>
            <CollapsibleTrigger aria-label={heading}>
              {heading} · {items.length}
            </CollapsibleTrigger>
            <CollapsibleContent bare>
              {items
                .filter((row) => row.section !== 'drawing')
                .map((row) => (
                  <ObjectRow key={row.section + row.id} row={row} {...handlers} />
                ))}
              {drawingBlocks(drawings).map((block) =>
                typeof block === 'string' ? (
                  <GroupBlock
                    key={'group:' + block}
                    name={block}
                    rows={drawings.filter((row) => row.group === block)}
                    {...handlers}
                  />
                ) : (
                  <ObjectRow key={'drawing:' + block.id} row={block} {...handlers} />
                ),
              )}
            </CollapsibleContent>
          </Collapsible>
        )
      })}
    </div>
  )
}

/** 绘图一节的排法：不在组里的一行一个；组在它第一个组员的位置出现一次（用组名占位）。 */
function drawingBlocks(rows: readonly ChartObjectRow[]): (ChartObjectRow | string)[] {
  const seen = new Set<string>()
  const blocks: (ChartObjectRow | string)[] = []
  for (const row of rows) {
    if (row.group === undefined) blocks.push(row)
    else if (!seen.has(row.group)) {
      seen.add(row.group)
      blocks.push(row.group)
    }
  }
  return blocks
}

function GroupBlock({
  name,
  rows,
  ...handlers
}: { name: string; rows: readonly ChartObjectRow[] } & ObjectTreeHandlers) {
  const { t } = useLingui()
  const { groups } = handlers
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(name)
  const hidden = rows.every((row) => row.hidden)
  const locked = rows.every((row) => row.locked)
  // 留空、没改、跟别的组撞名：改不成，留在编辑态并标出来（不悄悄变回原名）。
  const [rejected, setRejected] = useState(false)
  const commit = () => {
    if (draft.trim() === name || groups.rename(name, draft)) {
      setRenaming(false)
      setRejected(false)
    } else setRejected(true)
  }
  return (
    <div className="kc-object-group" role="group" aria-label={t`分组 ${name}`} data-group={name}>
      <div className={`kc-object-row is-group${hidden ? ' is-hidden' : ''}`}>
        {renaming ? (
          <TextInput
            aria-label={t({ message: '分组名', context: '绘图分组' })}
            autoFocus
            value={draft}
            aria-invalid={rejected}
            title={rejected ? t`名字不能留空，也不能跟别的分组重名` : undefined}
            onChange={(event) => {
              setDraft(event.currentTarget.value)
              setRejected(false)
            }}
            onBlur={() => {
              // 失焦时改不成就放弃，回到原名（不把焦点关在输入框里）。
              if (!(draft.trim() === name || groups.rename(name, draft))) setDraft(name)
              setRenaming(false)
              setRejected(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commit()
              else if (event.key === 'Escape') {
                event.stopPropagation()
                setDraft(name)
                setRenaming(false)
                setRejected(false)
              }
            }}
          />
        ) : (
          <Button
            size="sm"
            variant="ghost"
            type="button"
            className="kc-object-name"
            onClick={() => groups.select(name)}
          >
            <Folder aria-hidden className="kc-object-group-icon" />
            {name}
          </Button>
        )}
        <small>{rows.length}</small>
        <IconButton
          label={t`改名`}
          onClick={() => {
            setDraft(name)
            setRenaming(true)
          }}
        >
          <Pencil />
        </IconButton>
        <IconButton
          label={locked ? t`解锁` : t`锁定`}
          aria-pressed={locked}
          onClick={() => groups.patch(name, { locked: !locked })}
        >
          {locked ? <Lock /> : <LockOpen />}
        </IconButton>
        <IconButton label={hidden ? t`显示` : t`隐藏`} onClick={() => groups.patch(name, { hidden: !hidden })}>
          {hidden ? <EyeOff /> : <Eye />}
        </IconButton>
        <IconButton label={t`解散分组`} onClick={() => groups.dissolve(name)}>
          <Ungroup />
        </IconButton>
        <IconButton label={t`移除`} disabled={locked || !groups.canRemove()} onClick={() => groups.remove(name)}>
          <X />
        </IconButton>
      </div>
      <div className="kc-object-group-rows">
        {rows.map((row) => (
          <ObjectRow key={row.id} row={row} {...handlers} />
        ))}
      </div>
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
  selectedIds,
  groups,
}: { row: ChartObjectRow } & ObjectTreeHandlers) {
  const { t } = useLingui()
  const source = row.section === 'source'
  const drawing = row.section === 'drawing'
  return (
    <div className={`kc-object-row${row.hidden ? ' is-hidden' : ''}`} data-object={row.id}>
      {drawing ? (
        <Button
          size="sm"
          variant="ghost"
          type="button"
          className="kc-object-name"
          aria-pressed={selectedIds?.includes(row.id)}
          onClick={(event) => onSelect(row, event.ctrlKey || event.metaKey)}
        >
          {row.name}
        </Button>
      ) : (
        <span className="kc-object-name">{row.name}</span>
      )}
      <small>{row.note}</small>
      {onSettings && (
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
        <IconButton
          label={t`移除`}
          disabled={row.locked || (drawing && !groups.canRemove())}
          onClick={() => onRemove(row)}
        >
          <X />
        </IconButton>
      )}
    </div>
  )
}
