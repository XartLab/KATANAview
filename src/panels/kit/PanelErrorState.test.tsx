// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { PanelErrorState } from './PanelErrorState'

describe('PanelErrorState', () => {
  it('经由 PanelState 输出统一错误结构（标签、标题、原因与可选重试按钮）', () => {
    const html = renderToStaticMarkup(
      <PanelErrorState tag="出错" title="这个面板出错了" detail="连接中断" retryLabel="重新加载" onRetry={() => {}} />,
    )
    expect(html).toContain('kc-panel-state')
    expect(html).toContain('role="status"')
    expect(html).toContain('出错')
    expect(html).toContain('这个面板出错了')
    expect(html).toContain('<p>连接中断</p>')
    expect(html).toContain('重新加载</button>')
  })

  it('不传重试回调时不渲染多余按钮', () => {
    const html = renderToStaticMarkup(<PanelErrorState tag="出错" title="没取到数据" detail="超时" />)
    expect(html).toContain('没取到数据')
    expect(html).toContain('<p>超时</p>')
    expect(html).not.toContain('<button')
  })
})
