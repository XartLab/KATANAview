// SPDX-License-Identifier: AGPL-3.0-only
import { cva } from 'class-variance-authority'
import { useLingui } from '@lingui/react/macro'
import { ChevronDown } from 'lucide-react'
import { useId, useState, type ComponentProps } from 'react'
import { cn } from './cn'

// 任务清单：Agent 干活时的一张清单，一项一行，看得出哪些做完了、现在在做哪一项、做到多少、还剩什么。
// 新组件层的第一个样板（#1774，用户 2026-11-11「先试一个组件」，看过后「我觉得可以」）：照 shadcn 的做法写（源码在自己仓库里，样式用 Tailwind 类，状态挂在 data-* 上，
// 变体用 cva）。参照是 Kobra 的 Task List（kobra.systems/components/task-list，2026-11-11 读自页面并量了尺寸；
// 它是付费库，只看行为和量尺寸，一行代码没抄）：四种状态各有各的样子，字两档，动的东西只有正在做的那一项。
// 量到的：正文 14px/20px，标题 700；过渡 150ms、曲线 cubic-bezier(0.23, 1, 0.32, 1)（跟我们的 --ease-out 是同一条）；转圈匀速。

export type TaskState = 'pending' | 'running' | 'done' | 'failed'
export type Task = {
  id: string
  title: string
  state: TaskState
  /** 进行中的进度，0 到 1；不知道就不写，右边不出数。 */
  progress?: number
  /** 这一项的补充：做完的写结果（「42 只」），失败的写原因。 */
  note?: string
}

const title = cva('text-[14px] leading-5 transition-colors duration-150 ease-out', {
  variants: {
    state: {
      pending: 'text-ink-2',
      running: 'shimmer-text font-medium',
      // 删除线用背景画，才能从左往右划过去（text-decoration 不能做过渡）。
      done: 'text-ink-3 bg-[linear-gradient(currentColor,currentColor)] bg-[length:100%_1px] bg-[position:0_55%] bg-no-repeat',
      failed: 'text-ink',
    },
  },
})

function Glyph({ state }: { state: TaskState }) {
  if (state === 'running')
    return (
      <svg viewBox="0 0 16 16" className="size-4 flex-none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" strokeWidth="1.5" className="stroke-line-strong" />
        <path
          d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25"
          fill="none"
          strokeWidth="1.5"
          strokeLinecap="round"
          className="origin-center animate-[kc-spin_900ms_linear_infinite] stroke-brand"
        />
      </svg>
    )
  if (state === 'done')
    return (
      <svg
        viewBox="0 0 16 16"
        className="size-4 flex-none animate-[kc-pop_220ms_cubic-bezier(0.23,1,0.32,1)_both]"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="7" className="fill-ink-3" />
        <path
          d="M4.75 8.25 7 10.5l4.25-4.75"
          fill="none"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="12"
          className="animate-[kc-check_260ms_cubic-bezier(0.23,1,0.32,1)_120ms_both] stroke-surface-1"
        />
      </svg>
    )
  if (state === 'failed')
    return (
      <svg viewBox="0 0 16 16" className="size-4 flex-none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" strokeWidth="1.5" className="stroke-brand" />
        <path d="M8 4.75v4M8 11.1v.15" fill="none" strokeWidth="1.6" strokeLinecap="round" className="stroke-brand" />
      </svg>
    )
  return (
    <svg viewBox="0 0 16 16" className="size-4 flex-none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" fill="none" strokeWidth="1.5" className="stroke-ink-4" />
    </svg>
  )
}

export function TaskList({
  heading,
  tasks,
  defaultOpen = true,
  className,
  ...props
}: { heading: string; tasks: readonly Task[]; defaultOpen?: boolean } & Omit<ComponentProps<'section'>, 'children'>) {
  const { t } = useLingui()
  const [open, setOpen] = useState(defaultOpen)
  /** 读屏用的状态词：图标看不见的人靠它知道每一项到哪一步了。 */
  const stateWord = (state: TaskState) =>
    state === 'done' ? t`已完成` : state === 'running' ? t`进行中` : state === 'failed' ? t`失败` : t`未开始`
  const listId = useId()
  const done = tasks.filter((task) => task.state === 'done').length
  const running = tasks.some((task) => task.state === 'running')
  const failed = tasks.some((task) => task.state === 'failed')
  const overall: TaskState = failed ? 'failed' : running ? 'running' : done === tasks.length ? 'done' : 'pending'
  return (
    <section
      data-slot="task-list"
      data-state={open ? 'open' : 'closed'}
      className={cn('w-full overflow-hidden rounded-xl border border-line bg-surface-1 font-sans text-ink', className)}
      {...props}
    >
      <button
        type="button"
        data-slot="task-list-trigger"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
        className="flex h-11 w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-3.5 text-left text-ink outline-none transition-colors duration-150 ease-out hover:bg-surface-3 focus-visible:bg-surface-3 active:scale-[0.995]"
      >
        <Glyph state={overall} />
        <span className="flex-1 text-[14px] leading-5 font-semibold">{heading}</span>
        <span className="font-mono text-[12px] leading-5 text-ink-3 tabular-nums">
          <span className="text-ink">{done}</span>/{tasks.length}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn('size-4 text-ink-3 transition-transform duration-200 ease-out', open && 'rotate-180')}
        />
      </button>
      {/* 收起、展开：高度用 0fr ↔ 1fr 的网格行过渡，不用量内容高度。 */}
      <div
        className={cn(
          'grid transition-[grid-template-rows] duration-200 ease-out',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <ul id={listId} data-slot="task-list-items" className="m-0 min-h-0 list-none overflow-hidden p-0" inert={!open}>
          {tasks.map((task) => (
            <li
              key={task.id}
              data-slot="task"
              data-state={task.state}
              className="flex h-8 items-center gap-2.5 px-3.5 last:mb-2"
            >
              <Glyph key={task.state} state={task.state} />
              {/* 外面一层占满剩下的宽度并负责截断；里面一层只有文字那么宽，删除线、流光都画在它上面。 */}
              <span className="min-w-0 flex-1 truncate">
                <span className="sr-only">{stateWord(task.state)} </span>
                <span className={title({ state: task.state })}>{task.title}</span>
              </span>
              {task.state === 'running' && task.progress !== undefined ? (
                <span className="flex-none rounded-md bg-surface-3 px-1.5 font-mono text-[11px] leading-5 text-ink-2 tabular-nums">
                  {Math.round(task.progress * 100)}%
                </span>
              ) : task.note ? (
                <span
                  className={cn(
                    'max-w-[45%] flex-none truncate font-mono text-[11px] leading-5 tabular-nums',
                    task.state === 'failed' ? 'text-brand' : 'text-ink-3',
                  )}
                >
                  {task.note}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
