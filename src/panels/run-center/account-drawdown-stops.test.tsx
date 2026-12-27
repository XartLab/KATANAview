// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { EngineException } from '@katanaview/market/wire/engine'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { EngineStore } from '../../connections/service/engine'
import { DrawdownStops } from './DrawdownStops'
import { sameException } from './use-exception-resolve'

await activateLocale('zh-CN')
const row: EngineException = {
  id: 'ex-1',
  kind: 'account_drawdown_stop',
  market: 'OKX',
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
const store = {} as EngineStore
const html = (rows: EngineException[] | undefined, locked = false) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <DrawdownStops exceptions={rows} store={store} current locked={locked} />
    </I18nProvider>,
  ).replaceAll('<!-- -->', '')
const button = /<button[^>]*>恢复<\/button>/

describe('账户回撤停止单', () => {
  it('一张一行，带原因、确认文字、百分数和「恢复」', () => {
    const out = html([row, { ...row, id: 'ex-2', market: 'ashare.demo' }])
    expect(out).toContain('账户回撤停止 · OKX')
    expect(out).toContain('账户回撤停止 · ashare.demo')
    expect(out).toContain('解除后高点不变')
    expect(out).toContain('当前回撤 16.00% · 停止线 15.00% · 下一条停止线 20.00%')
    expect(out.match(new RegExp(button, 'g'))).toHaveLength(2)
    expect(out.match(button)![0]).not.toContain('disabled=""')
  })

  it('还差什么时不给按钮，原话写出来；读不到的百分数不猜', () => {
    const missing = '现在解不了: 读不到当前回撤'
    const out = html([
      {
        ...row,
        missing,
        releasable: false,
        releases: missing,
        drawdown_pct: null,
        stop_pct: null,
        next_stop_pct: null,
      },
    ])
    expect(out).not.toMatch(button)
    expect(out.split(missing)).toHaveLength(2)
    expect(out).toContain('当前回撤 读不到 · 停止线 读不到 · 下一条停止线 读不到')
  })

  it('交易锁锁着时按钮灰掉并说明；别的例外单和老引擎什么都不画', () => {
    const out = html([row], true)
    expect(out.match(button)![0]).toContain('disabled=""')
    expect(out).toContain('先解开顶栏的交易锁')
    expect(html([{ ...row, kind: 'fill_throttle' }])).toBe('')
    expect(html(undefined)).toBe('')
  })

  it('确认框开着时单子变了、没了、不能点了都不算同一张', () => {
    expect(sameException(row, [row])).toBe(true)
    expect(sameException(row, [{ ...row, token: 'k2' }])).toBe(false)
    expect(sameException(row, [{ ...row, releases: '别的话' }])).toBe(false)
    expect(sameException(row, [{ ...row, releasable: false }])).toBe(false)
    expect(sameException(row, [])).toBe(false)
  })
})
