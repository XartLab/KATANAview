// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { findLoadingText, findRestyled, fixLoadingText } from './check-loading-text.mjs'

const at = (body: string) => `import { Tabs } from '@katana-ui/react'\nexport const A = () => ${body}\n`
const count = (body: string) => findLoadingText(at(body)).found.length

describe('写死的等数据文字', () => {
  it('画在界面上的检出，三元里的也算', () => {
    expect(count('<p>{t`正在读取`}</p>')).toBe(1)
    expect(count('<p>{ok ? t`没有` : t`正在取日 K…`}</p>')).toBe(1)
    expect(count('<p>{busy && t`加载中`}</p>')).toBe(1)
  })
  it('属性、按钮、带数字的进度、别的话不管', () => {
    expect(count('<p aria-label={t`正在读取`}>1</p>')).toBe(0)
    expect(count('<button>{busy ? t`正在读取` : t`读`}</button>')).toBe(0)
    expect(count('<p>{t`正在取 ${1} / ${2}`}</p>')).toBe(0)
    expect(count('<p>{t`正在提交`}</p>')).toBe(0)
  })
  it('改完不再检出，引入只加一次', () => {
    const fixed = fixLoadingText(at('<p>{a ? t`正在读取` : t`加载中`}</p>'))
    expect(fixed).toContain("import { Skeleton, Tabs } from '@katana-ui/react'")
    expect(fixed).toContain('<Skeleton shape="inline" label={t`正在读取`} />')
    expect(findLoadingText(fixed).found).toEqual([])
    expect(fixLoadingText(fixed)).toBe(fixed)
  })
  it('没有引过组件库的文件也补上引入', () => {
    const fixed = fixLoadingText("import { t } from 'x'\nexport const A = () => <p>{t`正在读取`}</p>\n")
    expect(fixed.startsWith("import { Skeleton } from '@katana-ui/react'\nimport { t }")).toBe(true)
  })
  it('产品里改加载影子的零件要检出，摆外框不算', () => {
    expect(findRestyled('.a {\n}\n.a .k-loading-line { display: none; }')).toEqual([3])
    expect(findRestyled('/* .k-loading-line */ .a > .k-loading { padding: 0; }')).toEqual([])
  })
})
