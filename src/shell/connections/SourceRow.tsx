// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'
import { formatMonthDayMinute, formatTime, sameDay } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'

// 数据源矩阵的一行（#3021）：「A 股数据源」与「数据集来源」两节共用。一行三格：数据名 · 选来源 · 状态。
// 状态写两句：下拉没说出来的（选定 / 默认只写背后的上游，自动写现在用谁），最近一次真取数成没成、几点、没成的原因。
// 照 TSP 设置页的能力矩阵（shy3130/tick-stock-panel，MIT，d552e7f 读 frontend/src/pages/settings/DataSources.tsx：一项能力一张卡，
// 生效源 + 琥珀警示）；比它多「最近一次取数」与原因全文（TSP 只在悬停里给 note）。窄的时候三格上下排（data-sources.css 的容器查询）。

/** from：这一次实际给数的那一家（数据集取表成功时有）。 */
export type SourceLast =
  | { at: number; ok: true; via?: string; from?: string }
  | { at: number; ok: false; error: string; via?: string }

export function SourceMatrix({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useLingui()
  return (
    <div className="kc-src-matrix" role="table" aria-label={label}>
      <div role="row" className="kc-src-row is-head">
        <span role="columnheader">{t`数据`}</span>
        <span role="columnheader">{t`来源`}</span>
        <span role="columnheader">{t`状态`}</span>
      </div>
      {children}
    </div>
  )
}

export function SourceRow({
  name,
  code,
  pick,
  now,
  tag,
  problem,
  idle = false,
  last,
  never,
  attrs,
}: {
  name: string
  /** 名字下面的小字（能力编号、数据集编号）；不给不画。 */
  code?: string
  pick: ReactNode
  /**
   * 下拉没说出来的那部分：选定或默认时只写背后的上游（「腾讯，备用新浪、东方财富」），自动时写「自动 · 现在用 X」；
   * 跟下拉说的一样就不写（#3021 审：七行重复同一串来源名，上游和最近一次反被淹没）。
   */
  now?: string
  /** 小标签：选了不是默认的来源时写「选定」，一眼看出哪几行改过。 */
  tag?: string
  /** 现在取不到时的原因：整句标红。 */
  problem?: string
  /** 自动、又没有连上的来源：不是出错（还没连），淡写不标红。 */
  idle?: boolean
  last?: SourceLast
  /** 还没取过时写什么（「这次启动以来还没取过」）。 */
  never: string
  attrs?: Record<`data-${string}`, string | boolean>
}) {
  const { t } = useLingui()
  useDisplayZone()
  // 今天的只写时分秒，别的日子写月日时分（同检测日志）。「今天」按这一行挂上时算（不在渲染里取时间）。
  const [today] = useState(() => Date.now())
  const when = (at: number) => (sameDay(at, today) ? formatTime(at) : formatMonthDayMinute(at))
  const outcome = !last
    ? never
    : last.ok
      ? last.via
        ? t`最近一次 ${when(last.at)} 取到（当时用 ${last.via}）`
        : t`最近一次 ${when(last.at)} 取到`
      : last.via
        ? t`最近一次 ${when(last.at)} 没取到（当时用 ${last.via}）：${last.error}`
        : t`最近一次 ${when(last.at)} 没取到：${last.error}`
  const from = last?.ok ? last.from : undefined
  const lastText = from === undefined ? outcome : t`${outcome}，给数的是${from}`
  return (
    <div role="row" className="kc-src-row" {...attrs}>
      <span role="cell" className="kc-src-name">
        <b>{name}</b>
        {code !== undefined && <small>{code}</small>}
      </span>
      <span role="cell" className="kc-src-pick">
        {pick}
      </span>
      <span role="cell" className="kc-src-state" data-usable={problem === undefined}>
        {(problem !== undefined || now || tag) && (
          <span className={problem !== undefined ? 'kc-src-now is-error' : idle ? 'kc-src-now is-idle' : 'kc-src-now'}>
            {tag && <span className="kc-src-tag">{tag}</span>}
            {problem ?? now}
          </span>
        )}
        <span
          // 还没取过、别的来源当时的结果（后来换了源）用次要文字色；这个来源取到用正文色，没取到标红。
          className={!last || last.via ? 'kc-src-last' : last.ok ? 'kc-src-last is-ok' : 'kc-src-last is-error'}
          data-last={!last ? 'none' : last.ok ? 'ok' : 'failed'}
        >
          {lastText}
        </span>
      </span>
    </div>
  )
}

/** 一节的三态（只在设置 › 数据源里画；连接窗里这几种情况整节不显示，照旧）：没连服务、读取中、读不到（带重试）。 */
export function SourceNote({ text, tone, action }: { text: string; tone?: 'error'; action?: ReactNode }) {
  return (
    <div
      className={tone === 'error' ? 'kc-src-note is-error' : 'kc-src-note'}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <span>{text}</span>
      {action}
    </div>
  )
}
