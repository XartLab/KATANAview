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
export function Review({
  mode,
  before,
  after,
  extra,
  foot,
}: {
  mode: keyof typeof refs
  before: ReactNode
  after: ReactNode
  extra?: ReactNode
  foot: ReactNode | ((expand: () => void) => ReactNode)
}) {
  const acct = mode === 'account'
  const [size, setSize] = useState('normal')
  if (!new URLSearchParams(location.search).has('solo')) {
    return (
      <section className={'kr kr-direct kr-' + mode}>
        <div className="kr-stage kr-after">{after}</div>
        <div className="kr-tools">
          {extra}
          <a href={'?solo=' + mode + '-plan'} target="_blank" rel="noreferrer">
            放大对照 ↗
          </a>
        </div>
      </section>
    )
  }
  return (
    <section className={'kr kr-' + mode} data-size={size}>
      <ReviewNav id={mode + '-plan'} title={acct ? '账户明细' : '自选与联动'} />
      <div className="kr-top">
        <div>
          <strong>{acct ? '把第一屏留给持仓和委托' : '空列表也能直接开始盯盘'}</strong>
          <span>
            {acct
              ? '模拟盘 · 合成行情 · 上下两块共享查看账户，不改下单账户'
              : '独立自选 · 公开行情 · 仅在这张画板内生效'}
          </span>
        </div>
        <ToggleGroup
          size="sm"
          aria-label="对比尺寸"
          value={size}
          onValueChange={(v) => {
            if (v) setSize(v)
          }}
        >
          {Object.entries({ normal: '常规', low: '矮窗', narrow: '窄窗', full: '展开提案' }).map(([id, name]) => (
            <ToggleGroupItem key={id} value={id}>
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {size !== 'full' && (
        <>
          <div className="kr-label">
            <b>现在</b>
            {acct
              ? '切到订单，账户、权益、页签和订单范围占了四层。'
              : '列表为空时，分时图只能提示去另一个面板添加品种。'}
          </div>
          <div className="kr-stage kr-before">{before}</div>
          <div className="kr-refs">
            {refs[mode].map(([title, body, url]) => (
              <a href={url} target="_blank" rel="noreferrer" key={title}>
                <b>{title} ↗</b>
                {body}
              </a>
            ))}
          </div>
        </>
      )}
      <div className="kr-label kr-next">
        <b>提案</b>
        {acct
          ? '先切当前委托，再切 SIM-B。默认只留一行，权益按需展开。'
          : '直接加当前品种或搜索，再切换视图。每页共用同一份自选。'}
        {extra}
      </div>
      <div className="kr-stage kr-after">{after}</div>
      <footer className="kr-foot">{typeof foot === 'function' ? foot(() => setSize('full')) : foot}</footer>
    </section>
  )
}
