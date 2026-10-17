// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { MultiSelect } from './MultiSelect'

const OPTIONS = [
  ['name', '名称'],
  ['value', '值'],
  ['line', '线形图'],
] as const
const noop = () => {}

const trigger = (values: string[]) =>
  renderToStaticMarkup(<MultiSelect values={values} options={OPTIONS} onValues={noop} empty="隐藏" label="商品代码" />)

describe('MultiSelect 的触发器', () => {
  it('写已选项的名字，按选项的顺序，不按选的先后', () => {
    expect(trigger(['line', 'value'])).toContain('值、线形图')
    expect(trigger(['name'])).toContain('名称<')
  })

  it('一个都没选写 empty；名字挂在触发器上', () => {
    const html = trigger([])
    expect(html).toContain('隐藏')
    expect(html).not.toContain('名称')
    expect(html).toContain('aria-label="商品代码"')
  })
})
