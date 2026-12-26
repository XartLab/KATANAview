// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { ReleaseEngine, ReleaseEngineConfirm } from './ReleaseEngine'

const clicks = new Map<string, () => void>()
vi.mock('../../ui/Button', () => ({
  Button: ({ children, onClick, autoFocus }: { children: string; onClick: () => void; autoFocus?: boolean }) => {
    clicks.set(children, onClick)
    return <button autoFocus={autoFocus}>{children}</button>
  },
}))
// 对话框走 portal，静态渲染画不出来：这里只摊开内容。
vi.mock('../../ui/ConsoleDialog', () => ({
  ConsoleDialog: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
}))

beforeAll(() => activateLocale('zh-CN'))
beforeEach(() => clicks.clear())
const html = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

describe('解除引擎账户要先确认', () => {
  it('入口只是入口：没弹确认、点它不解除', () => {
    const release = vi.fn()
    const shown = html(<ReleaseEngine accountName="主账户" onRelease={release} />)
    expect(shown).not.toContain('确认解除')
    clicks.get('这个账户不再由引擎管')!()
    expect(release).not.toHaveBeenCalled()
  })

  it('确认框先说后果，确认按钮不预先拿焦点；取消不解除，确认才解除', () => {
    const confirm = vi.fn()
    const close = vi.fn()
    const shown = html(<ReleaseEngineConfirm accountName="主账户" onConfirm={confirm} onClose={close} />)
    expect(shown).toContain('之后这个账户的手动单不再查引擎限额')
    expect(shown).toContain('会自动恢复检查')
    expect(shown.toLowerCase()).not.toContain('autofocus')
    clicks.get('取消')!()
    expect(close).toHaveBeenCalledOnce()
    expect(confirm).not.toHaveBeenCalled()
    clicks.get('确认解除')!()
    expect(confirm).toHaveBeenCalledOnce()
  })
})
