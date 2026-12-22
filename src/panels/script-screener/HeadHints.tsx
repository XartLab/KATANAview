// SPDX-License-Identifier: AGPL-3.0-only
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@katana-ui/react'
import { DataGridHostProvider } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react'

// 表头的口径提示（#2846 设计评审）：不再每列挂一个「i」（八个图标太吵，还挤着下一列的名字），改成表头文字本身带虚线下划线，
// 悬停或键盘聚焦到表头的排序按钮时出提示。DataGrid 的表头不收自定义内容（只认字符串的 label 与 sub），
// 所以在外面一层按事件冒泡认出是哪一列（表头格的 data-col），提示锚在一个盖住那一格、不接指针的空 span 上。
// 出现的延时照应用里的 Tooltip（悬停 500ms，src/ui/Tooltip.tsx）；键盘聚焦立即出，Esc、按下、移出就收。
// 带提示的列不再要原生 title（不然 500ms 后我们的提示、约一秒后浏览器的提示各出一个）；别的列照 kit/DataTable 的写法写「点一下排序」。

const DELAY_MS = 500

type Shown = { id: string; left: number; top: number; width: number; height: number; button: HTMLElement | null }

export function HeadHints({ hints, children }: { hints: Readonly<Record<string, string>>; children: ReactNode }) {
  const { t } = useLingui()
  const [shown, setShown] = useState<Shown | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const tipId = useId()

  const headerOf = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>('[role=columnheader][data-col]') : null
  const hide = () => {
    clearTimeout(timer.current)
    setShown(null)
  }
  const show = (header: HTMLElement, delay: number) => {
    const id = header.dataset.col ?? ''
    if (!hints[id]) return hide()
    if (shown?.id === id) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const rect = header.getBoundingClientRect()
      setShown({
        id,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        button: header.querySelector('button'),
      })
    }, delay)
  }
  // 读屏：提示开着时，表头的排序按钮经 aria-describedby 指向提示（按钮是 DataGrid 画的，只能在这里挂上、收起时摘掉）。
  useEffect(() => {
    const button = shown?.button
    if (!button) return
    button.setAttribute('aria-describedby', tipId)
    return () => button.removeAttribute('aria-describedby')
  }, [shown, tipId])
  useEffect(() => () => clearTimeout(timer.current), [])

  const onPointerOver = (event: PointerEvent<HTMLDivElement>) => {
    const header = headerOf(event.target)
    if (header) show(header, shown ? 0 : DELAY_MS)
    else if (shown || timer.current) hide()
  }
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const header = headerOf(event.target)
    // 只在键盘到达时出（鼠标点表头排序也会聚焦，那时已经有悬停的提示或不该再冒一个）。
    if (header && event.target instanceof Element && event.target.matches(':focus-visible')) show(header, 0)
  }
  const text = shown ? hints[shown.id] : undefined

  return (
    <DataGridHostProvider
      value={{
        labels: {
          sortTitle: (column) =>
            hints[column.id] ? '' : t({ message: `${column.label}：点一下排序，再点反过来`, context: 'tooltip' }),
        },
      }}
    >
      <div
        className="kc-sscan-grid"
        onPointerOver={onPointerOver}
        onPointerLeave={hide}
        onPointerDown={hide}
        onFocus={onFocus}
        onBlur={hide}
        onKeyDown={(event) => event.key === 'Escape' && hide()}
      >
        {children}
        <TooltipProvider>
          <Tooltip open={text !== undefined}>
            <TooltipTrigger asChild>
              <span
                aria-hidden="true"
                className="kc-sscan-head-anchor"
                style={
                  shown ? { left: shown.left, top: shown.top, width: shown.width, height: shown.height } : undefined
                }
              />
            </TooltipTrigger>
            <TooltipContent className="k-tip" side="top" id={tipId}>
              {text}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </DataGridHostProvider>
  )
}
