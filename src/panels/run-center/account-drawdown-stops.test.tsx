// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { EngineLock } from '@katanaview/market/wire/engine'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { EngineStore } from '../../connections/service/engine'
import { EngineLocks } from './EngineLocks'

await activateLocale('zh-CN')
const row: EngineLock = {
  lock: 'account_drawdown',
  id: 'crypto_okx-live',
  why: '账户回撤到停止线',
  effect: '解除后高点不变',
  since: 1,
  token: 'k1',
  releasable: true,
  drawdown_pct: '16.00',
  stop_pct: '15.00',
  next_stop_pct: '20.00',
}
const store = {} as EngineStore
const html = (locks: EngineLock[] | undefined, locked = false) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <EngineLocks locks={locks} store={store} current locked={locked} />
    </I18nProvider>,
  ).replaceAll('<!-- -->', '')
const button = /<button[^>]*>恢复<\/button>/

describe('账户回撤停止单', () => {
  it('每个账户一行，带原因、引擎的话、百分数和「恢复」', () => {
    const out = html([row, { ...row, id: 'daily' }])
    expect(out).toContain('账户回撤停止 · crypto_okx-live')
    expect(out).toContain('账户回撤停止 · 日终账户回撤闸')
    expect(out).toContain('解除后高点不变')
    expect(out).toContain('当前回撤 16.00% · 停止线 15.00% · 下一条停止线 20.00%')
    expect(out.match(new RegExp(button, 'g'))).toHaveLength(2)
    expect(out.match(button)![0]).not.toContain('disabled=""')
  })

  it('解不了的不给按钮，写引擎的原因；读不到的百分数不猜', () => {
    const out = html([
      {
        ...row,
        effect: '现在解不了: 读不到当前回撤',
        releasable: false,
        drawdown_pct: null,
        stop_pct: null,
        next_stop_pct: null,
      },
    ])
    expect(out).not.toMatch(button)
    expect(out).toContain('现在解不了: 读不到当前回撤')
    expect(out).toContain('当前回撤 读不到 · 停止线 读不到 · 下一条停止线 读不到')
  })

  it('交易锁锁着时按钮灰掉并说明；没有这种行什么都不画', () => {
    const out = html([row], true)
    expect(out.match(button)![0]).toContain('disabled=""')
    expect(out).toContain('先解开顶栏的交易锁')
    expect(html([])).toBe('')
    expect(html(undefined)).toBe('')
  })
})
