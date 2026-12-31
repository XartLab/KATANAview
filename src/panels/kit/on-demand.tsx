// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { PanelState } from './PanelState'

type Gate = { when: boolean; onDismiss?: () => void }

/** 取分块失败或浮层渲染出错停在这里，不冒到应用的错误页（那样连全局急停都没了）。 */
class Boundary extends Component<{ fallback: (error: Error) => ReactNode; children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }
  render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children
  }
}

function Failed({ error, retry, dismiss }: { error: Error; retry: () => void; dismiss?: () => void }) {
  const { t } = useLingui()
  const body = (
    <PanelState tag={t`出错`} title={t`这一块没加载出来`} actions={<Button onClick={retry}>{t`重试`}</Button>}>
      <p>{error.message}</p>
    </PanelState>
  )
  if (!dismiss) return body
  return (
    <ConsoleDialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss()
      }}
      title={t`没加载出来`}
      description={t`这个窗口的代码没取到，可以重试，主界面照常用。`}
      width={420}
    >
      {body}
    </ConsoleDialog>
  )
}

/**
 * 浮层的代码还没到（在取、取失败、重试中）时接住键盘：焦点还在原处，不拦的话按键会落到图表快捷键上（E 撤全部挂单、Q 平仓）。
 * 打的字先存着，浮层画出来、它的输入框拿到焦点后补进去。带 Ctrl / Meta / Alt 的组合键照常走（Ctrl+K 还能关掉命令搜索）。
 */
function KeyHold({ arrived, cancel, done }: { arrived: boolean; cancel: () => void; done: () => void }) {
  const typed = useRef('')
  const latest = useRef({ cancel, done })
  useLayoutEffect(() => {
    latest.current = { cancel, done }
  })
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.key === 'Tab') return
      // 焦点在急停上时，按住回车或空格就是在急停：任何时候都放行。
      const target = event.target as Element | null
      if ((event.key === 'Enter' || event.key === ' ') && target?.closest?.('[data-never-hold]')) return
      // 失败的小窗里，回车、空格、Esc 照常操作它。
      const inDialog = target?.closest?.('[role="dialog"]')
      if (inDialog && (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key === 'Escape') latest.current.cancel()
      else if (event.key === 'Backspace') typed.current = typed.current.slice(0, -1)
      else if (event.key.length === 1) typed.current += event.key
    }
    // 粘贴跟打字一样先存着。
    const onPaste = (event: ClipboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      typed.current += event.clipboardData?.getData('text') ?? ''
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('paste', onPaste, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('paste', onPaste, true)
    }
  }, [])
  useEffect(() => {
    if (!arrived) return
    // 浮层的焦点在它挂上后的副作用里才落位（落位时还可能全选），等两帧再补字。
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        type(document.activeElement, typed.current)
        latest.current.done()
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [arrived])
  return null
}

/** 照原生打字写进对话框里那个文字框：有选区就替换，没有就插在光标处；走原生的 value setter 再发 input，受控组件才收得到。 */
function type(field: Element | null, text: string) {
  if (!text || !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return
  const { selectionStart: start, selectionEnd: end, value, inputMode } = field
  if (start === null || end === null || !field.closest('[role="dialog"]')) return
  // 预填了数的框（告警价格）：盲打的数接上去会拼成另一个价格（100 后面打 50 变 10050），没全选就不补。
  if (inputMode === 'decimal' && value && !(start === 0 && end === value.length)) return
  const next = value.slice(0, start) + text + value.slice(end)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set?.call(field, next)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.setSelectionRange(start + text.length, start + text.length)
}

function Arrived({ onArrive }: { onArrive: () => void }) {
  useEffect(onArrive, [onArrive])
  return null
}

/**
 * 按需加载：第一次要用（when）时才取代码并挂上，之后一直挂着，内部状态与退场动效照旧。静态引用会进首屏
 * （scripts/check-first-screen.mjs）。preload 给空闲时预取，第一次打开不用等。
 * 失败只留在自己这一块，能重试；给了 onDismiss 的是浮层，失败时出一个能关掉的小窗，关掉后下次打开重新取。
 */
export function onDemand<P extends object>(load: () => Promise<ComponentType<P>>) {
  let pending: Promise<{ default: ComponentType<P> }> | undefined
  let loaded: ComponentType<P> | undefined
  const resolve = () => {
    pending ??= load()
      .then((component) => {
        loaded = component
        return { default: component }
      })
      .catch((error: unknown) => {
        pending = undefined
        throw error
      })
    return pending
  }
  // lazy 记住失败，重试要换一个新的。
  const pick = () => loaded ?? (lazy(resolve) as unknown as ComponentType<P>)
  function OnDemand({ when, onDismiss, ...props }: P & Gate) {
    // 同 lazyBody：预取完了第一次打开就同步画出来（紧跟着的按键不丢）；挂上时选定一个，之后不换。
    const [mounted, setMounted] = useState<{ Shown: ComponentType<P>; attempt: number } | null>(null)
    const [hold, setHold] = useState<'loading' | 'arrived' | null>(null)
    const [arrive] = useState(() => () => setHold((state) => state && 'arrived'))
    if (when && !mounted) {
      // 已经取到的当场画出来，不用接键盘。
      if (onDismiss && !loaded) setHold('loading')
      setMounted({ Shown: pick(), attempt: 0 })
    }
    if (!mounted) return null
    // 代码到了而浮层已经关掉：没有要补字的框了。
    if (hold === 'arrived' && !when) setHold(null)
    const { Shown, attempt } = mounted
    const retry = () => setMounted({ Shown: pick(), attempt: attempt + 1 })
    const dismiss =
      onDismiss &&
      (() => {
        setMounted(null)
        setHold(null)
        onDismiss()
      })
    return (
      <>
        <Boundary key={attempt} fallback={(error) => <Failed error={error} retry={retry} dismiss={dismiss} />}>
          <Suspense fallback={null}>
            <Shown {...(props as unknown as P)} />
            {hold && <Arrived onArrive={arrive} />}
          </Suspense>
        </Boundary>
        {/* 代码没到就关掉了（如再按一次 Ctrl+K）：按键马上还给主界面 */}
        {when && hold && dismiss && (
          <KeyHold arrived={hold === 'arrived'} cancel={dismiss} done={() => setHold(null)} />
        )}
      </>
    )
  }
  return Object.assign(OnDemand, { preload: () => resolve().catch(() => undefined) })
}
