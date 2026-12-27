// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { EngineException } from '@katanaview/market/wire/engine'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { DrawdownStops, goToDrawdownStop } from './DrawdownStops'
import { sameException } from './use-exception-resolve'

await activateLocale('zh-CN')
const row: EngineException = {
  id: 'ex-1',
  kind: 'account_drawdown_stop',
  market: 'OKX',
  strategy_id: null,
  account: null,
  why: '账户回撤到停止线',
  since: 1,
  action: 'confirm',
  todo: '看过当前回撤, 决定是否恢复开仓',
  releases: '解除后高点不变',
  missing: null,
  releasable: true,
  token: 'k1',
  drawdown_pct: '16.00',
  stop_pct: '15.00',
  next_stop_pct: '20.00',
}
const html = (rows: EngineException[] | undefined, current = true) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <DrawdownStops exceptions={rows} current={current} />
    </I18nProvider>,
  )

describe('回撤闸下面的指路', () => {
  it('有账户回撤停止单时只说去要处理里恢复，不带恢复按钮和单子内容', () => {
    const out = html([row, { ...row, id: 'ex-2' }])
    expect(out.match(/已停，去要处理里恢复/g)).toHaveLength(1)
    expect(out).not.toContain('解除后高点不变')
    expect(out).not.toMatch(/>恢复<\/button>/)
  })

  it('别的例外单、过期快照、老引擎都不画', () => {
    expect(html([{ ...row, kind: 'fill_throttle' }])).toBe('')
    expect(html([row], false)).toBe('')
    expect(html(undefined)).toBe('')
  })

  it('点了滚到要处理里那一行并给焦点', () => {
    const target = { scrollIntoView: vi.fn(), focus: vi.fn() }
    const querySelector = vi.fn(() => target)
    goToDrawdownStop({ closest: () => ({ querySelector }) } as unknown as Element)
    expect(querySelector).toHaveBeenCalledWith('[data-drawdown-stop]')
    expect(target.scrollIntoView).toHaveBeenCalled()
    expect(target.focus).toHaveBeenCalled()
  })

  it('确认框开着时单子变了、没了、不能点了都不算同一张', () => {
    expect(sameException(row, [row])).toBe(true)
    expect(sameException(row, [{ ...row, token: 'k2' }])).toBe(false)
    expect(sameException(row, [{ ...row, releases: '别的话' }])).toBe(false)
    expect(sameException(row, [{ ...row, releasable: false }])).toBe(false)
    expect(sameException(row, [])).toBe(false)
  })
})
