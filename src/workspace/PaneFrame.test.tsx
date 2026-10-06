import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PaneFrame, type PaneFrameActions } from './PaneFrame'

const noop = () => {}
const actions: PaneFrameActions = {
  onFocus: noop, onChoose: noop, onSelectTab: noop, onCloseTab: noop, onMaximize: noop, onClose: noop,
  onRename: noop, onReplace: noop, onClone: noop, onOpen: noop, onCloseOthers: noop, onCloseAll: noop,
}

function emptyPane(position: number) {
  return renderToStaticMarkup(<PaneFrame widgets={[]} activeWidgetIndex={0} position={position} catalog={[]} focused={false}
    maximized={false} canMaximize canClose canClone canOpen hasOtherPanes actions={actions} />)
}

describe('PaneFrame 的无障碍名字', () => {
  // axe landmark-unique：两个空格子都叫「空白区域」时读屏分不出（#5）。
  it('同名格子带上序号，地标名字不重复', () => {
    expect(emptyPane(1)).toContain('aria-label="空白区域（窗格 1）"')
    expect(emptyPane(2)).toContain('aria-label="空白区域（窗格 2）"')
  })

  // axe heading-order：页面一级标题之下，空格子的引导标题接二级，不跳级。
  it('空格子的引导标题是二级标题', () => {
    expect(emptyPane(1)).toContain('<h2>设置您的工作区</h2>')
  })

  // axe aria-prohibited-attr：没有角色的 header 不许带 aria-label。
  it('格子头不带 aria-label', () => {
    expect(emptyPane(1)).not.toMatch(/<header[^>]*aria-label=/)
  })
})
