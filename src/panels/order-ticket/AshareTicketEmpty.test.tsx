// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { AshareTicketEmpty, dabanNote, openLimitUp } from './AshareTicketEmpty'

beforeAll(() => activateLocale('zh-CN'))

// 下单面板在 A 股品种上的空态：不能手动下单，但要给一条去处——打板面板。

const html = (replaying: boolean) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <AshareTicketEmpty
        symbol="605990.XSHG"
        replaying={replaying}
        onSelect={() => {}}
        onReplay={() => {}}
        onDaban={() => ({ ok: true })}
      />
    </I18nProvider>,
  )

describe('A 股下单面板的空态', () => {
  it('有「去打板」按钮，并用一句话说明打板面板里能做什么', () => {
    const out = html(false)
    expect(out).toContain('A 股暂不支持手动交易')
    expect(out).toContain('去打板')
    expect(out).toContain('选票规则')
    expect(out).toContain('选择品种')
    expect(out).toContain('开始回放')
  })

  it('写出是哪个品种：同组里头部只剩色点与字母（#2357）', () => {
    expect(html(false)).toContain('<p>605990</p>')
  })

  it('回放已经开着时不再出「开始回放」，「去打板」仍在', () => {
    const out = html(true)
    expect(out).not.toContain('开始回放')
    expect(out).toContain('去打板')
  })

  it('去打板没成（标签满了）：把原因和怎么办写在按钮下面；成了不写', () => {
    expect(dabanNote({ ok: true, id: 'x' })).toBeNull()
    expect(dabanNote({ ok: false, message: '放不下：这个窗格的标签满了，先关掉一个标签再试' })).toBe(
      '放不下：这个窗格的标签满了，先关掉一个标签再试',
    )
  })

  it('去打板：打开打板面板（已有就切过去，由 showPanel 决定）', () => {
    const shown: string[] = []
    openLimitUp({ showPanel: (kind: string) => (shown.push(kind), { ok: true }) } as never)
    expect(shown).toEqual(['limitUpOrders'])
  })
})
