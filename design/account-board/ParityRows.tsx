// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Tag, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { useState } from 'react'
import { labels, type tables } from './parity'

export function ParityRows({ rows, search }: { rows: typeof tables.atas.rows; search: string }) {
  const [state, setState] = useState('all')
  const needle = search.toLowerCase().trim()
  const found = rows.filter(
    (row) =>
      (state === 'all' || state === String(row.state)) &&
      [row.section, row.heading, row.original, row.description, row.current, row.issue, row.source]
        .join(' ')
        .toLowerCase()
        .includes(needle),
  )
  // 长表按需追加，避免每次按键都挂载上千个条目。筛选始终覆盖整张表。
  const [limit, setLimit] = useState(40)
  return (
    <>
      <div className="kb-status">
        <ToggleGroup
          size="sm"
          value={state}
          aria-label="对齐状态"
          onValueChange={(value) => {
            if (value) {
              setState(value)
              setLimit(40)
            }
          }}
        >
          <ToggleGroupItem value="all">全部</ToggleGroupItem>
          {labels.map((label, i) => (
            <ToggleGroupItem key={label} value={String(i)}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span>匹配 {found.length} 条</span>
      </div>
      {found.slice(0, limit).map((row) => (
        <article key={row.line}>
          <div>
            <strong>{row.original}</strong>
            <small>{row.heading}</small>
            <Tag>{labels[row.state]}</Tag>
          </div>
          <div>
            <p>{row.description}</p>
            <p>{row.current}</p>
            <code>
              行 {row.line} · {row.issue} · {row.source}
            </code>
          </div>
        </article>
      ))}
      {limit < found.length && (
        <Button size="sm" onClick={() => setLimit((n) => n + 40)}>
          继续查看 · 剩余 {found.length - limit} 条
        </Button>
      )}
    </>
  )
}
