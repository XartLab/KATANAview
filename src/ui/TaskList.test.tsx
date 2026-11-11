// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import { TaskList, type Task } from './TaskList'

const render = (tasks: Task[], defaultOpen = true) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <TaskList heading="任务" tasks={tasks} defaultOpen={defaultOpen} />
    </I18nProvider>,
  )

const tasks: Task[] = [
  { id: 'a', title: '读取自选列表', state: 'done', note: '42 只' },
  { id: 'b', title: '计算波动率', state: 'running', progress: 0.4 },
  { id: 'c', title: '写出结论', state: 'pending' },
]

describe('TaskList', () => {
  it('每一项带自己的状态；头上写做完几项、共几项', () => {
    const html = render(tasks)
    expect([...html.matchAll(/data-slot="task" data-state="(\w+)"/g)].map((match) => match[1])).toEqual([
      'done',
      'running',
      'pending',
    ])
    expect(html).toMatch(/<span class="text-ink">1<\/span>\/3/)
  })

  it('进行中的出进度牌（四舍五入到整数百分比），做完的出结果', () => {
    const html = render(tasks)
    expect(html).toContain('>40%<')
    expect(html).toContain('>42 只<')
    // 没给进度就不出数：不知道的不写 0%。
    expect(render([{ id: 'b', title: '计算波动率', state: 'running' }])).not.toContain('%<')
  })

  it('读屏的人听得到每一项的状态', () => {
    const html = render([...tasks, { id: 'd', title: '回测', state: 'failed', note: '数据源超时' }])
    for (const word of ['已完成', '进行中', '未开始', '失败']) expect(html).toContain(`class="sr-only">${word} <`)
    expect(html).toContain('>数据源超时<')
  })

  it('收起时按钮说自己收起了，列表不可交互', () => {
    const html = render(tasks, false)
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-state="closed"')
    expect(html).toMatch(/data-slot="task-list-items"[^>]*inert/)
    expect(render(tasks)).toContain('aria-expanded="true"')
  })
})
