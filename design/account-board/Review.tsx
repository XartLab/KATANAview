// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type ReactNode } from 'react'
import { ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import './review.css'

// 2026-12-22 按公开帮助和 OpenMarket 网页实测记录操作，不引入第三方实现。
const refs = {
  account: [
    [
      'ATAS',
      '按账户、品种和时间筛日志，切页保留范围',
      'https://help.atas.net/en/articles/17216772-trading-journal-trading-statistics',
    ],
    ['OpenMarket', '实测 35 px 一行放页签和账户，明细可收起', 'https://openmarket.xyz/chart/YxUvClo7'],
    [
      'TradingView',
      '账户摘要与明细页面分开配置',
      'https://www.tradingview.com/charting-library-docs/latest/trading_terminal/account-manager/',
    ],
    ['OKX', '当前委托与历史委托分开查', 'https://www.okx.com/zh-hans/help/pair-related-information-view-app-web'],
  ],
  watch: [
    ['ATAS', '在列表末行添加，或选现成列表，拖往图表与 DOM', 'https://help.atas.net/en/articles/17216915-watchlist'],
    [
      'TradingView',
      '在图表上按 Alt + W 加入当前品种',
      'https://www.tradingview.com/support/solutions/43000542366-how-to-quickly-add-a-symbol-to-the-watchlist/',
    ],
    ['OKX', '在交易对旁点星标加入自选', 'https://www.okx.com/en-us/help/trading-settings-faq'],
    ['KATANA', '复用工作台的品种搜索，点选多个品种后关窗', '?solo=watchlist'],
  ],
}
const pages = [
  ['account-plan', '账户'],
  ['watch-plan', '自选'],

  ['', '整张白板'],
]
export function ReviewNav({ id, title }: { id: string; title: string }) {
  return (
    <header className="kr-head">
      <div>
        <span>KATANA</span>
        <h2>{title}</h2>
      </div>
      <nav aria-label="对照画板">
        {pages.map(([key, label]) => (
          <a key={key} href={key ? '?solo=' + key : './'} aria-current={key === id ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
    </header>
  )
}
export function Review({ panel, foot }: { panel: ReactNode; foot: (expand: () => void) => ReactNode }) {
  const [size, setSize] = useState('normal')
  if (!new URLSearchParams(location.search).has('solo')) {
    return (
      <section className="kr kr-direct kr-account">
        <div className="kr-stage">{panel}</div>
        <div className="kr-tools">
          <span>模拟盘 · 合成行情 · 仅限当前白板</span>
          <a href="?solo=account-plan" target="_blank" rel="noreferrer">
            放大查看 ↗
          </a>
        </div>
      </section>
    )
  }
  return (
    <section className="kr kr-account" data-size={size}>
      <ReviewNav id="account-plan" title="账户明细" />
      <div className="kr-top">
        <div>
          <strong>模拟盘 · 合成行情</strong>
          <span>撤单仅作用于当前白板，风控设置只读。</span>
        </div>
        <ToggleGroup
          size="sm"
          aria-label="对比尺寸"
          value={size}
          onValueChange={(v) => {
            if (v) setSize(v)
          }}
        >
          {Object.entries({ normal: '常规', low: '矮窗', narrow: '窄窗', full: '展开' }).map(([id, name]) => (
            <ToggleGroupItem key={id} value={id}>
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="kr-stage">{panel}</div>
      <footer className="kr-foot">{foot(() => setSize('full'))}</footer>
      {size !== 'full' && (
        <div className="kr-refs">
          {refs.account.map(([title, body, url]) => (
            <a href={url} target="_blank" rel="noreferrer" key={title}>
              <b>{title} ↗</b>
              {body}
            </a>
          ))}
        </div>
      )}
    </section>
  )
}
