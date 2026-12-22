// SPDX-License-Identifier: AGPL-3.0-only
import { useState, useEffect, useRef } from 'react'
import { Button, Input, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { CATALOG_ITEMS } from '../../src/panels/catalog'
import { isBuilt } from '../../src/panels/registry'
import { coreAudit } from './audit-core'
import { analysisAudit } from './audit-analysis'
import { cnAudit } from './audit-cn'
import { ReviewNav } from './Review'
import './audit.css'

const fields = [
  '打开后能否开始',
  '缺条件怎么办',
  'KatanaUI 复用',
  '成熟产品对照',
  '入口与归属',
  '窄窗与全屏建议',
  '搜索与 Agent',
]
const account = new Set([
  'accounts',
  'positions',
  'orders',
  'trades',
  'journal',
  'riskManager',
  'riskBoard',
  'orderTicket',
])
const watch = new Set([
  'multiMinute',
  'watchlist',
  'watchlist-risk',
  'watchlist-scatter',
  'tickerTape',
  'scriptScreener',
])
const jumps: Record<string, string> = {
  accounts: '权益 水下回撤 资产 交易日志 仓位 委托 订单 成交 风险',
  journal: '净值 水下回撤 复盘',
  trades: '成交',
  backtest: '复盘 策略 权益曲线与回撤',
  watchlist: '迷你 K 线 迷你K',
  orderBook: 'DOM Delta 盘口',
  riskManager: '限额',
  orderTicket: '下单 票据',
}
const refs: Record<string, string> = {
  'position-calculator': '17218500-drawing-objects-long-position-short-position',
  symbolDetails: 'https://help.atas.net/en/support/solutions/articles/72000602406',
  tradesLiquidations: 'https://help.atas.net/en/support/solutions/articles/72000660311-aggregated-liquidations',
  objects: '17216726-drawing-objects-management',
  news: '17216908-the-news-module',
  editor: '18361841-atas-script-write-your-own-indicators-in-the-script-editor',
  scriptScreener: '18361841-atas-script-write-your-own-indicators-in-the-script-editor',
  volumeStats: '17218583-cluster-statistics',
  liquidityStats: '17218662-dom-power',
  marketStats: '17216833-heatmap',
  heatmap: '17216833-heatmap',
  screener: '17216915-watchlist',
  depthChart: '17218659-depth-of-market',
  backtest: 'https://atas.net/blog/atas-market-replay/',
  replayTrading: 'https://atas.net/blog/atas-market-replay/',
  chart: '17216718-chart-window',
  accounts: '17216764-trading-from-main-window',
  journal: '17216772-trading-journal-trading-statistics',
  riskManager: '18346921-risk-management-in-atas',
  watchlist: '17216915-watchlist',
  orderBook: '17216906-smart-dom-window-overview',
  orderTicket: '17216775-trading-panel-for-classical-markets',
}
const labels: Record<string, string> = {
  all: '全部',
  account: '账户相关',
  watch: '自选联动',
  core: '基础面板',
  analysis: '通用分析',
  cn: 'A 股预设',
}
const levels: Record<string, string> = { P0: '阻塞或易误操作', P1: '需要绕行', P2: '优化或待验证' }
const built = CATALOG_ITEMS.filter((item) => isBuilt(item.kind) && !['dom', 'bookDelta'].includes(item.kind))
type Row = readonly [string, 'P0' | 'P1' | 'P2', string, string, string, string, string, string, string, string]
const entries: readonly Row[] = [...coreAudit, ...analysisAudit, ...cnAudit]
const records = new Map(entries.map((row) => [row[0], row]))
function catalog() {
  return built.map((item) => {
    const id = item.tool ?? item.kind
    const row = records.get(id)
    if (!row) throw Error('缺少核对记录 ' + id)
    const [, priority, ...rest] = row
    const where = rest.pop()!
    const group = !item.tool ? 'core' : id.startsWith('cn-') ? 'cn' : 'analysis'
    const topic = account.has(id) ? 'account' : watch.has(id) ? 'watch' : ''
    const help =
      refs[id] ??
      refs[
        topic === 'watch'
          ? 'watchlist'
          : id === 'riskBoard'
            ? 'riskManager'
            : id === 'trades'
              ? 'journal'
              : topic === 'account'
                ? 'accounts'
                : ''
      ]
    return {
      id,
      name: item.name,
      group,
      topic,
      priority,
      where,
      values: rest,
      help,
      keywords: [item.name, id, jumps[id]].join(' ').toLowerCase(),
    }
  })
}
export function EntryAudit() {
  const [items] = useState(catalog)
  const [group, inGroup] = useState('all')
  const [level, atLevel] = useState('')
  const [query, search] = useState('')
  const [pick, select] = useState(() => new URLSearchParams(location.search).get('entry') ?? 'accounts')
  const [body, includeBody] = useState(false)
  const matches = (key: string) => items.filter((x) => key === 'all' || x.topic === key || x.group === key)
  const visible = matches(group).filter(
    (x) =>
      (!level || x.priority === level) &&
      (!query.trim() ||
        (body ? x.keywords + ' ' + x.values.join(' ').toLowerCase() : x.keywords).includes(query.trim().toLowerCase())),
  )
  const index = Math.max(
    0,
    visible.findIndex((x) => x.id === pick),
  )
  const item = visible[index]
  const chosen = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const el = chosen.current
    const menu = el?.parentElement
    if (el && menu) {
      const { top, bottom } = el.getBoundingClientRect()
      const clip = menu.getBoundingClientRect()
      if (top < clip.top || bottom > clip.bottom)
        menu.scrollTop += top - clip.top - (menu.clientHeight - el.clientHeight) / 2
    }
  }, [item?.id, query, level, group, body])
  const unique = new Set(items.map((i) => i.id)).size
  const complete =
    unique === 117 &&
    unique === items.length &&
    unique === records.size &&
    entries.length === unique &&
    entries.every((row) => row.length === 10 && row.every((value) => value.trim()))
  return (
    <section className="kr kr-audit">
      <ReviewNav id="audit" title="入口逐项核对" />
      <div className="kr-top">
        <div>
          <strong>{complete ? '117 个入口 · 7 项核对' : '目录已变动，需要重新核对'}</strong>
          <span>按本地源码核对 · 2026-12-22 · 窗口布局为建议，未逐项实测。扩展包动态入口另计。</span>
        </div>
        <div className="kr-levels">
          {Object.entries(levels).map(([id, label]) => (
            <button key={id} aria-pressed={id === level} onClick={() => atLevel(id === level ? '' : id)}>
              <em data-p={id}>{id}</em> {label} <b>{items.filter((x) => x.priority === id).length}</b>
            </button>
          ))}
        </div>
      </div>
      <div className="kr-filters">
        <ToggleGroup
          value={group}
          aria-label="入口范围"
          size="sm"
          onValueChange={(g) => {
            if (g) inGroup(g)
          }}
        >
          {Object.entries(labels).map(([id, name]) => (
            <ToggleGroupItem key={id} value={id}>
              {name} {matches(id).length}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Input
          size="sm"
          type="search"
          aria-label="查找入口"
          value={query}
          placeholder="名称、ID 或回撤"
          onChange={(e) => search(e.target.value)}
        />
        <label>
          <input type="checkbox" checked={body} onChange={(e) => includeBody(e.target.checked)} />
          含正文
        </label>
      </div>
      <div className="kr-results">
        <aside>
          <div>
            <b>入口</b>
            <span>
              {visible.length} / {items.length}
            </span>
          </div>
          <div className="kr-menu" key={group + level + query + body}>
            {visible.map((x) => (
              <button
                ref={item?.id === x.id ? chosen : undefined}
                key={x.id}
                aria-pressed={item?.id === x.id}
                onClick={() => select(x.id)}
              >
                <em data-p={x.priority}>{x.priority}</em>
                <span>{x.name}</span>
              </button>
            ))}
          </div>
        </aside>
        {item ? (
          <article key={item.id}>
            <header>
              <div>
                <h3>{item.name}</h3>
                <span className="kr-id">
                  {labels[item.group]} · {item.id} · {index + 1} / {visible.length}
                </span>
              </div>
              <div>
                {item.topic && (
                  <a href={'?solo=' + item.topic + '-plan'}>试用{item.topic === 'watch' ? '自选' : '账户'}提案 ↗</a>
                )}
                <Button size="sm" disabled={!index} onClick={() => select(visible[index - 1].id)}>
                  上一项
                </Button>
                <Button size="sm" disabled={index === visible.length - 1} onClick={() => select(visible[index + 1].id)}>
                  下一项
                </Button>
              </div>
            </header>
            <dl>
              {item.values.map((value, i) => (
                <div key={fields[i]}>
                  <dt>
                    <small>0{i + 1}</small>
                    {fields[i]}
                  </dt>
                  <dd>
                    {value}
                    {i === 3 && item.help && (
                      <>
                        {' '}
                        <a
                          href={
                            item.help.startsWith('https://')
                              ? item.help
                              : 'https://help.atas.net/en/articles/' + item.help
                          }
                          target="_blank"
                          rel="noreferrer"
                        >
                          ATAS 参考 ↗
                        </a>
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="kr-origin">
              源码 <code>{item.where}</code>
            </div>
            <p>
              {item.group === 'cn'
                ? 'A 股按本地市场规则核对。ATAS 提供交互参照，行情和板块口径另核。'
                : 'ATAS 优先。未找到同类交互的条目保留待核说明或标明其他产品参照。'}
            </p>
          </article>
        ) : (
          <div className="kr-start">
            <span>没有匹配的入口</span>
            <Button
              onClick={() => {
                inGroup('all')
                atLevel('')
                search('')
              }}
            >
              清除筛选
            </Button>
          </div>
        )}
      </div>
      <footer className="kr-foot">
        按入口计数，含分析面板和它的 75 个快捷入口。DOM 与 Delta 归订单簿。<a href="?solo=inventory">组件使用情况 ↗</a>
        <a href="?solo=atas">工作区与 ATAS ↗</a>
      </footer>
    </section>
  )
}
