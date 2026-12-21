// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { initialWorkspaceState } from '../model'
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
  it('用「工作区管理 › 导出」同一个格式写的模板会被收下，面板 id、联动组、列、工具条都带全（#2087 审阅 8）', () => {
    const exported = initialWorkspaceState().workspaces[0]!
    const checked = checkBoard({ name: '演示看板', market: exported.market, layout: exported.layout })
    expect('workspace' in checked).toBe(true)
    if ('workspace' in checked) expect(checked.workspace.layout.panes.length).toBe(exported.layout.panes.length)
  })
  it('作者手写的简化形状（缺联动组、设置字段）过不了校验，原因写出来', () => {
    expect('problems' in checkBoard(template('chart'))).toBe(true)
  })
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
