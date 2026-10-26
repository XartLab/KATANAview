// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { IconButton } from './IconButton'
import { TooltipText } from './TooltipText'

describe('Tooltip（#720）', () => {
  it('提示框里是名字和快捷键的键帽；没有快捷键只有名字', () => {
    const html = renderToStaticMarkup(<TooltipText label="对象树" keys="Alt+O" />)
    expect(html).toContain('对象树')
    expect(html.match(/<kbd/g)).toHaveLength(2)
    expect(renderToStaticMarkup(<TooltipText label="对象树" />)).not.toContain('<kbd')
  })

  it('图标按钮留 aria-label，不再写原生 title', () => {
    const html = renderToStaticMarkup(
      <IconButton label="设置">
        <svg />
      </IconButton>,
    )
    expect(html).toContain('aria-label="设置"')
    expect(html).not.toContain('title=')
  })
})
