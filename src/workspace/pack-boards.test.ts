// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { buildPackBoards, checkBoard } from './pack-boards'

const template = (kind: string) => ({
  name: '演示看板',
  layout: {
    panes: [
      { id: 'p1', widgets: [{ id: 'w1', kind, config: { settings: {}, templateName: null } }], activeWidgetIndex: 0 },
    ],
    tree: { type: 'pane', paneId: 'p1' },
    focusedPaneId: 'p1',
    maximizedPaneId: null,
  },
})

describe('扩展看板模板的校验', () => {
  it('不是对象、没有 layout 的不收', () => {
    expect('problems' in checkBoard(null)).toBe(true)
    expect('problems' in checkBoard({ name: 'x' })).toBe(true)
  })
  it('用了不存在的面板种类：不收，原因里写出种类', () => {
    const checked = checkBoard(template('no-such-panel'))
    expect('problems' in checked).toBe(true)
    if ('problems' in checked) expect(JSON.stringify(checked.problems[0]?.values)).toContain('no-such-panel')
  })
  it('没连上或没取到清单：没有模板', () => {
    expect(buildPackBoards({ status: 'loading', view: null })).toEqual([])
  })
})
