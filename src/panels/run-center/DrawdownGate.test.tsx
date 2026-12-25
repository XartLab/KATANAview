// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { DrawdownGate } from './DrawdownGate'

await activateLocale('zh-CN')
const html = (node: ReactElement) =>
  renderToString(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

const gate = (patch: Partial<NonNullable<Parameters<typeof DrawdownGate>[0]['gate']>> = {}) => ({
  warnPct: '5',
  stopPct: '10',
  missing: [],
  status: 'ok' as const,
  drawdownPct: '2.00',
  peakEquity: '1000',
  equity: '980',
  currency: 'USD',
  at: Date.UTC(2026, 11, 25, 10),
  ...patch,
})
const none = { drawdownPct: null, peakEquity: null, equity: null, at: null }

describe('回撤闸', () => {
  it('四种状态各有标题，数值原样写出并带判定时间', () => {
    for (const [status, title] of [
      ['ok', '回撤闸：正常'],
      ['warn', '回撤闸：警戒'],
      ['stopped', '回撤闸：已停止加仓（减仓和止损照常）'],
      ['unknown', '回撤闸：无法判断'],
    ] as const)
      expect(html(<DrawdownGate current gate={gate({ status })} />)).toContain(title)
    const out = html(<DrawdownGate current gate={gate({ drawdownPct: '12.00' })} />)
    for (const piece of ['当前回撤 12.00%', '账户高点 1000 USD', '当前权益 980 USD', '判定于', '停止线 10%'])
      expect(out).toContain(piece)
  })

  it('没配线：写没有回撤闸和原因', () => {
    const out = html(
      <DrawdownGate
        current
        gate={gate({ warnPct: null, stopPct: null, status: 'unknown', missing: ['没配线'], ...none })}
      />,
    )
    expect(out).toContain('没有回撤闸')
    expect(out).toContain('没配线')
    expect(out).not.toContain('停止线')
  })

  it('线配了但没在起作用（回放、拿不到权益）：另一个标题；停止单开着时写已停止', () => {
    const out = html(
      <DrawdownGate current gate={gate({ status: 'unknown', missing: ['网关没给账户总权益'], ...none })} />,
    )
    expect(out).toContain('回撤闸没在起作用')
    expect(out).not.toContain('没有回撤闸')
    expect(
      html(<DrawdownGate current gate={gate({ status: 'stopped', missing: ['网关没给账户总权益'] })} />),
    ).toContain('回撤闸：已停止加仓')
  })

  it('字段缺了都明说不能确认', () => {
    expect(html(<DrawdownGate current gate={undefined} />)).toContain('不能确认有没有闸')
    expect(html(<DrawdownGate current gate={gate({ status: null, ...none })} />)).toContain('不能确认有没有触发')
  })

  it('快照过期：不写正常，写当前状态不知道和上次判定时间', () => {
    const out = html(<DrawdownGate current={false} gate={gate()} />)
    expect(out).toContain('回撤闸：当前状态不知道')
    expect(out).not.toContain('回撤闸：正常')
    expect(out).toContain('is-warn')
    expect(out).toContain('判定于')
  })
})
