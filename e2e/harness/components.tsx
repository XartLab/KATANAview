// SPDX-License-Identifier: AGPL-3.0-only
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import { i18n } from '../../src/i18n/i18n'
import '../../src/styles/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/chat.css'
import '../../src/ui/shadcn.css'
import { TaskList, type Task } from '../../src/ui/TaskList'
import { ComponentsShowcase } from './components-showcase'

// 组件库展示页（#1774）：新组件层（shadcn 写法加 Tailwind）的件都摆在这一页上，开发时看样子，浏览器测试也用它。只在测试台里，不进产品。
// 上半块是任务清单：左边是现在的样子（Agent 的步骤在对话里就是一段 Markdown 列表，用现有的 .k-md 皮肤），右边是新组件，
// 同一份数据、同一个进度，按钮推进。下半块是 shadcn 的基础件。数据是演示用的，写在页面上。
// 主题：默认 Graphite；加 ?theme=console 看 Console。

const STEPS: readonly { title: string; note: string }[] = [
  { title: '读取自选列表「A 股核心」', note: '42 只' },
  { title: '拉取近 60 个交易日的日 K', note: '2,520 根' },
  { title: '计算波动率与最大回撤', note: '0.8 秒' },
  { title: '回测均线突破信号', note: '胜率 54%' },
  { title: '写出结论与风险提示', note: '3 条' },
]

/** 走到第 at 步、这一步做到 progress：前面的做完，后面的没开始；fail 时当前这一步失败。 */
const tasksAt = (at: number, progress: number, fail: boolean): Task[] =>
  STEPS.map((step, index) => {
    const id = `t${index}`
    if (index < at) return { id, title: step.title, state: 'done', note: step.note }
    if (index > at) return { id, title: step.title, state: 'pending' }
    if (fail) return { id, title: step.title, state: 'failed', note: '数据源超时' }
    return { id, title: step.title, state: 'running', progress }
  })

function Gallery() {
  const [at, setAt] = useState(2)
  const [progress, setProgress] = useState(0.4)
  const [fail, setFail] = useState(false)
  const [auto, setAuto] = useState(false)
  useEffect(() => {
    if (!auto || fail || at >= STEPS.length) return
    const timer = window.setInterval(() => {
      setProgress((value) => {
        if (value < 0.9) return value + 0.2
        setAt((step) => step + 1)
        return 0
      })
    }, 700)
    return () => window.clearInterval(timer)
  }, [auto, fail, at])
  const tasks = tasksAt(at, progress, fail)
  const reset = () => {
    setAt(0)
    setProgress(0)
    setFail(false)
  }
  const button =
    'h-7 cursor-pointer rounded-md border border-line-strong bg-transparent px-2.5 text-[12px] text-ink-2 transition-[color,border-color,transform] duration-150 ease-out hover:border-ink-3 hover:text-ink active:scale-[0.97]'
  return (
    <div data-kit className="flex min-h-screen flex-col items-center gap-8 bg-surface-0 px-6 py-12 font-sans text-ink">
      <header className="flex flex-col items-center gap-3">
        <h1 className="m-0 text-[15px] font-semibold">组件库</h1>
        <p className="m-0 text-[12px] text-ink-3">演示数据 · 新组件层：shadcn 写法加 Tailwind，颜色走主题的 token</p>
        <div className="flex gap-2">
          <button
            type="button"
            className={button}
            onClick={() => {
              setFail(false)
              setProgress(0)
              setAt((step) => Math.min(step + 1, STEPS.length))
            }}
          >
            下一步
          </button>
          <button type="button" className={button} onClick={() => setProgress((value) => Math.min(value + 0.2, 1))}>
            进度 +20%
          </button>
          <button type="button" className={button} onClick={() => setFail((value) => !value)}>
            {fail ? '取消失败' : '这一步失败'}
          </button>
          <button type="button" className={button} aria-pressed={auto} onClick={() => setAuto((value) => !value)}>
            {auto ? '停止自动' : '自动播放'}
          </button>
          <button type="button" className={button} onClick={reset}>
            重来
          </button>
        </div>
      </header>
      <main className="grid w-full max-w-[920px] grid-cols-1 items-start gap-8 md:grid-cols-2">
        <section aria-label="现在的写法" data-side="now">
          <h2 className="m-0 mb-3 text-[11px] font-medium tracking-wider text-ink-3">现在 · 对话里的一段列表</h2>
          <div className="k-md rounded-xl border border-line bg-surface-1 px-3.5 py-3">
            <p>
              <strong>任务</strong>（{tasks.filter((task) => task.state === 'done').length}/{tasks.length}）
            </p>
            <ul>
              {tasks.map((task) => (
                <li key={task.id}>
                  {task.state === 'done' ? '✓ ' : task.state === 'running' ? '… ' : task.state === 'failed' ? '✗ ' : ''}
                  {task.title}
                  {task.state === 'running' && task.progress !== undefined
                    ? `（${Math.round(task.progress * 100)}%）`
                    : task.note
                      ? `（${task.note}）`
                      : ''}
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section aria-label="新做法" data-side="new">
          <h2 className="m-0 mb-3 text-[11px] font-medium tracking-wider text-ink-3">
            新做法 · shadcn 写法加 Tailwind
          </h2>
          <TaskList heading="任务" tasks={tasks} />
        </section>
      </main>
      <ComponentsShowcase />
    </div>
  )
}

document.documentElement.dataset.theme = new URLSearchParams(location.search).get('theme') ?? 'graphite'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider i18n={i18n}>
      <Gallery />
    </I18nProvider>
  </StrictMode>,
)
