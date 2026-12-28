// SPDX-License-Identifier: AGPL-3.0-only
import { katanaUIVersion } from './board-version'
import { useState } from 'react'
import { Input, Tag, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { inventory, replacements } from './inventory-data'
import { coverage } from './atas-coverage'
import { tables, labels } from './parity'
import { ParityRows } from './ParityRows'
import './inventory.css'

const direct = inventory.filter((item) => item.uses.length)
const indirect = inventory.filter((item) => item.indirect)
const unused = inventory.filter((item) => !item.indirect && !item.uses.length)
const overlaps = replacements.filter((entry) => !direct.some((item) => item.name === entry.name))
const categories = [
  ['used', '已接入', direct.length],
  ['legacy', '旧实现待核', overlaps.length],
  ['indirect', '库内间接', indirect.length],
  ['unused', '未接入', unused.length],
] as const
const flows = [
  ['scenes', '使用场景', coverage.length],
  ['sections', '逐节统计', tables.atas.sections.length],
  ['atas', 'ATAS X', tables.atas.rows.length],
  ['tradingview', 'TradingView', tables.tradingview.rows.length],
  ['openmarket', 'OpenMarket', tables.openmarket.rows.length],
] as const

export function ComponentInventory({ atas }: { atas: boolean }) {
  const [view, setView] = useState(atas ? 'scenes' : 'legacy')
  const [search, setSearch] = useState('')
  const match = (values: string[]) => values.join(' ').toLowerCase().includes(search.toLowerCase().trim())
  const components = view === 'used' ? direct : view === 'indirect' ? indirect : unused
  const table = view === 'tradingview' || view === 'openmarket' ? tables[view] : tables.atas
  const all = atas ? flows : categories
  return (
    <section className="kb-audit">
      <header>
        <strong>
          {atas
            ? view === 'tradingview'
              ? 'TradingView 对齐'
              : view === 'openmarket'
                ? 'OpenMarket 对齐'
                : 'ATAS 对齐'
            : 'KatanaUI 组件盘点'}
        </strong>
        <Tag>{atas ? 'KATANA 工作台' : `v${katanaUIVersion}`}</Tag>
        <span>
          {atas ? '对齐表 ' + table.rows.length.toLocaleString('en-US') + ' 行' : inventory.length + ' 种组件'}
        </span>
      </header>
      <div className="kb-filters">
        <ToggleGroup
          size="sm"
          aria-label={atas ? '对照方式' : '使用状态'}
          value={view}
          onValueChange={(value) => {
            if (value) {
              setView(value)
              setSearch('')
            }
          }}
        >
          {all.map(([key, label, count]) => (
            <ToggleGroupItem key={key} value={key}>
              {label} <b>{count}</b>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Input
          size="sm"
          type="search"
          placeholder={atas ? '查找功能或工作区' : '查找组件或源文件'}
          aria-label={atas ? '筛选场景' : '筛选组件'}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {atas && (
        <div className="kb-totals">
          {labels.map((label, i) => (
            <span key={label}>
              {label} <b>{table.totals[i]}</b>
            </span>
          ))}
        </div>
      )}
      <div key={view + search} className="kb-list">
        {view === 'scenes' ? (
          coverage
            .filter((item) => match(Object.values(item)))
            .map((item) => (
              <article key={item.task} className="kb-scene">
                <div>
                  <strong>{item.task}</strong>
                  <small>{item.place}</small>
                  <a href={item.source} target="_blank" rel="noreferrer">
                    ATAS 参考 ↗
                  </a>
                </div>
                <div>
                  <p>
                    <span>ATAS</span>
                    {item.atas}
                  </p>
                  <p>
                    <span>现状</span>
                    {item.current}
                  </p>
                  <p>
                    <span>差距</span>
                    {item.gap}
                  </p>
                  <code>{item.evidence}</code>
                </div>
              </article>
            ))
        ) : view === 'sections' ? (
          <table>
            <thead>
              <tr>
                <th>模块</th>
                <th>行数</th>
                {labels.map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.sections
                .filter(([name]) => match([String(name)]))
                .map((row) => (
                  <tr key={row[0]}>
                    {row.map((value, index) => (
                      <td key={index}>{value}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        ) : atas ? (
          <ParityRows rows={table.rows} search={search} />
        ) : view === 'legacy' ? (
          overlaps
            .filter((item) => match(Object.values(item)))
            .map((item) => (
              <article key={item.name}>
                <div>
                  <strong>{item.name}</strong>
                  <code>{item.source}</code>
                </div>
                <p>{item.note}</p>
              </article>
            ))
        ) : (
          components
            .filter((item) => match([item.name, ...item.entries, ...item.uses]))
            .map((item) => (
              <details key={item.entry + item.name}>
                <summary>
                  <strong>{item.name}</strong>
                  <code>{item.entry}</code>
                  <span>
                    {item.uses.length ? item.uses.length + ' 个文件' : item.indirect ? '库内引用' : '未发现引用'}
                  </span>
                </summary>
                {item.entries.map((path) => (
                  <code key={path}>{path}</code>
                ))}
                {item.uses.map((path) => (
                  <code key={path}>{path}</code>
                ))}
              </details>
            ))
        )}
      </div>
      <footer>
        {atas
          ? '按仓库对齐表逐行重算，保留历史标记。条目可能重复或滞后，不能当作实测通过率。'
          : view === 'legacy'
            ? '这些面板已有同类库组件。逐项核对专业功能后再替换，数量包含在未接入中。'
            : '按 src/ 生产代码静态引用统计，包含条件分支和适配层。白板示例与测试不计入工作台。'}
      </footer>
    </section>
  )
}
