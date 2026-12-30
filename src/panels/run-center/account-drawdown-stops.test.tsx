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
    expect(sameException(row, [row])).toBeTruthy()
    expect(sameException(row, [{ ...row, token: 'k2' }])).toBeNull()
    expect(sameException(row, [{ ...row, releasable: false }])).toBeNull()
    expect(sameException(row, [])).toBeNull()
  })

  it('token 没变、只是百分数和带百分数的话变了：还是同一张，显示用最新的', () => {
    const seen = { ...row, releases: '现在回撤 16.00%, 停止线 15%。解除后高点不变: 回撤到 20% 再停' }
    const next = { ...seen, drawdown_pct: '16.40', releases: seen.releases.replace('16.00', '16.40') }
    expect(sameException(seen, [next])).toBe(next)
    expect(sameException(seen, [{ ...next, token: 'k2' }])).toBeNull()
  })

  it('token 没变但后果换了话，或停止线改了：算变了', () => {
    const seen = { ...row, releases: '现在回撤 16.00%。回撤到 20% 再停' }
    expect(sameException(seen, [{ ...seen, releases: '现在回撤 21.00%。解除后马上又会停' }])).toBeNull()
    expect(sameException(seen, [{ ...seen, stop_pct: '12.00' }])).toBeNull()
    expect(sameException(seen, [{ ...seen, next_stop_pct: '25.00' }])).toBeNull()
  })

  it('别的单子话变了仍算变了', () => {
    const other = { ...row, kind: 'fill_throttle' }
    expect(sameException(other, [{ ...other, releases: '别的话' }])).toBeNull()
  })
})
