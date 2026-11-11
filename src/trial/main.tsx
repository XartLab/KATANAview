// SPDX-License-Identifier: AGPL-3.0-only
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/tokens.css'
import '../styles/base.css'
import '../ui/ui.css'
import '../styles/chat.css'
import './trial.css'
import { Showcase } from './Showcase'
import { TaskList, type Task } from './TaskList'

// 试做页：左边是现在的样子（Agent 的步骤在对话里就是一段 Markdown 列表，用现有的 .k-md 皮肤），
// 右边是新做法做的任务清单。同一份数据、同一个进度，按钮推进，方便并排比。数据是演示用的，写在页面上。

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

const PALETTES = [
  ['', '现在 · Console'],
  ['graphite', '石墨 · Graphite'],
  ['oil', '石墨 · 油画信号色'],
] as const

const SWATCHES = [
  ['强调', '--signal-orange'],
  ['提示', '--signal-amber'],
  ['涨', '--pnl-up'],
  ['跌', '--pnl-down'],
  ['字', '--ink-100'],
  ['次要字', '--ink-300'],
  ['线', '--line-200'],
  ['面', '--bg-300'],
] as const

function Trial() {
  const [palette, setPalette] = useState<string>(() => new URLSearchParams(location.search).get('p') ?? '')
  useEffect(() => {
    // 石墨与油画都用产品里的 Graphite 主题（data-theme）；油画再盖一层信号色（data-palette）。
    if (palette) document.documentElement.dataset.theme = 'graphite'
    else delete document.documentElement.dataset.theme
    if (palette === 'oil') document.documentElement.dataset.palette = 'oil'
    else delete document.documentElement.dataset.palette
    const url = new URL(location.href)
    if (palette) url.searchParams.set('p', palette)
    else url.searchParams.delete('p')
    history.replaceState(null, '', url)
  }, [palette])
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
    <div data-trial className="flex min-h-screen flex-col items-center gap-8 bg-surface-0 px-6 py-12 font-sans text-ink">
      <header className="flex flex-col items-center gap-3">
        <h1 className="m-0 text-[15px] font-semibold">组件试做 · 任务清单</h1>
        <p className="m-0 text-[12px] text-ink-3">演示数据 · 同一份进度，左边是现在的写法，右边是新做法</p>
        <div className="flex gap-1 rounded-lg bg-surface-1 p-1" role="radiogroup" aria-label="配色">
          {PALETTES.map(([id, name]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={palette === id}
              onClick={() => setPalette(id)}
              className={`h-7 cursor-pointer rounded-md border-0 px-3 text-[12px] transition-colors duration-150 ease-out ${
                palette === id ? 'bg-surface-3 font-medium text-ink' : 'bg-transparent text-ink-3 hover:text-ink'
              }`}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap justify-center gap-3" aria-label="色样">
          {SWATCHES.map(([name, token]) => (
            <span key={token} className="flex items-center gap-1.5 text-[11px] text-ink-3">
              <i className="inline-block size-3.5 rounded-[3px] border border-line" style={{ background: `var(${token})` }} />
              {name}
            </span>
          ))}
        </div>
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
          <TaskList tasks={tasks} />
        </section>
      </main>
      <Showcase />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Trial />
  </StrictMode>,
)
