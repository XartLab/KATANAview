// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { EngineStore } from '../../connections/service/engine'
import { DrawdownGate } from './DrawdownGate'
import { DrawdownGateSettings, gateReadBack, ReplyNote, SaveEffect } from './DrawdownGateSettings'
import { gateReasonHint } from './gate-reasons'

await activateLocale('zh-CN')
const html = (node: ReactElement) =>
  renderToString(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

const gate = {
  warnPct: '10',
  stopPct: '15',
  missing: [] as string[],
  status: 'ok' as const,
  drawdownPct: null,
  peakEquity: null,
  equity: null,
  currency: 'USD',
  at: null,
  enabled: true,
  since: 100,
}
const store = {} as EngineStore
const entry = (value: Parameters<typeof DrawdownGateSettings>[0]['gate']) =>
  html(<DrawdownGateSettings gate={value} realMoney={false} current store={store} />)

describe('账户回撤线设置', () => {
  it('老引擎不报 enabled 或没报闸：没有入口', () => {
    const { enabled: _enabled, since: _since, ...old } = gate
    expect(entry(old)).toBe('')
    expect(entry(undefined)).toBe('')
    expect(entry(gate)).toContain('设置账户回撤线')
  })

  it('沙盒不说下一次快照起生效，引擎回执那句也不接', () => {
    const sandbox = { ...gate, missing: ['执行模式 sandbox 没有实时回撤闸'] }
    const message = '已写入, 下一次账户快照起生效'
    for (const out of [html(<SaveEffect gate={sandbox} />), html(<ReplyNote gate={sandbox} message={message} />)]) {
      expect(out).toContain('沙盒没有实时回撤闸，用同一个工作区跑模拟盘或实盘时生效')
      expect(out).not.toContain('下一次账户快照')
    }
    expect(html(<SaveEffect gate={gate} />)).toContain('下一次账户快照起生效')
    expect(html(<ReplyNote gate={gate} message={message} />)).toContain(message)
  })

  it('读回：起用时间换了且开关和线一致才算', () => {
    const sent = { enabled: true, warn: '10.0', stop: '15', since: 99 }
    expect(gateReadBack(gate, sent)).toBe(true)
    expect(gateReadBack(gate, { ...sent, since: 100 })).toBe(false)
    expect(gateReadBack(gate, { ...sent, stop: '20' })).toBe(false)
    expect(gateReadBack(gate, { ...sent, enabled: false })).toBe(false)
    expect(gateReadBack({ ...gate, enabled: false, warnPct: null, stopPct: null }, { ...sent, enabled: false })).toBe(
      true,
    )
  })

  it('例外单读不到时不说闸是正常的；已停照样说已停', () => {
    const shown = (status: 'ok' | 'stopped') =>
      html(<DrawdownGate current ticketsUnreadable gate={{ ...gate, status }} />)
    expect(shown('ok')).toContain('例外单读不到，有没有停着不知道')
    expect(shown('ok')).not.toContain('回撤闸：正常')
    expect(shown('ok')).toContain('is-warn')
    expect(shown('stopped')).toContain('已停止加仓')
  })

  it('每种原因各说各的；模式和缺权益不叫人改配置', () => {
    for (const reason of ['执行模式 replay 没有实时回撤闸', '没拿到账户总权益: 网关停报, 或 uta 版本不带 totalEq']) {
      for (const settable of [true, false]) expect(gateReasonHint(reason, settable)).not.toContain('katana.toml')
      expect(gateReasonHint(reason, true)).not.toBeNull()
    }
    const unset = 'katana.toml 没配 [risk.drawdown] warn_pct / stop_pct'
    expect(gateReasonHint(unset, false)).toContain('改完重启引擎')
    expect(gateReasonHint(unset, true)).not.toContain('重启')
    expect(gateReasonHint('D:/w/katana.toml [risk.drawdown] 写错了: x', true)).toContain('读不出来')
    expect(gateReasonHint('找不到工作区: 设 KATANA_WORKSPACE 指向有 katana.toml 的目录', true)).toContain(
      'KATANA_WORKSPACE',
    )
    expect(gateReasonHint('别的原因', true)).toBeNull()
    expect(html(<DrawdownGate current gate={{ ...gate, missing: ['执行模式 replay 没有实时回撤闸'] }} />)).toContain(
      '改线或改配置都不会让它起作用',
    )
  })
})
