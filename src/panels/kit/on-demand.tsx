// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Component, lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react'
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
    if (when && !mounted) setMounted({ Shown: pick(), attempt: 0 })
    if (!mounted) return null
    const { Shown, attempt } = mounted
    const retry = () => setMounted({ Shown: pick(), attempt: attempt + 1 })
    const dismiss =
      onDismiss &&
      (() => {
        setMounted(null)
        onDismiss()
      })
    return (
      <Boundary key={attempt} fallback={(error) => <Failed error={error} retry={retry} dismiss={dismiss} />}>
        <Suspense fallback={null}>
          <Shown {...(props as unknown as P)} />
        </Suspense>
      </Boundary>
    )
  }
  return Object.assign(OnDemand, { preload: () => resolve().catch(() => undefined) })
}
