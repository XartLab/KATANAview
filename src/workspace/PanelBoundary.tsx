// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Component, createRef, type ErrorInfo, type ReactNode } from 'react'
import { log } from '../logging/log'
import { PanelState } from '../panels/kit/PanelState'
import { Button } from '../ui/Button'
import { StaleNote } from '../ui/StaleNote'

// 一个面板出错只坏它自己（照 Grafana 的面板、VS Code 的视图各自兜底；React 的错误边界）：面板主体渲染或 effect 里抛出的错误
// 停在这个面板里，别的面板与外壳照常。面板实例变了（换品种、改设置，resetKey 换了一个）自动再试一次。
// 错误照样由 React 打到控制台，另记一条进日志（来源 panel，#235）。
//
// 决策记录 0037：出错的这一格留着最后一次好的画面，顶上写「停在 14:32 · 原因」，不白屏。React 的错误边界一接住错误就卸掉整棵子树，
// 没法「不卸载」；这里在卸掉之前（getSnapshotBeforeUpdate，此时 DOM 还是上一次提交的样子）把这一格的 DOM 拷一份成 HTML，
// 出错后原样摆出来（不能点、不读屏）。不靠「用上一次的 props 再渲染一遍」：面板从仓库里读的数据才是出错的原因时，那样会再抛一次。
// 限制：画在 OffscreenCanvas 上的画布（图表）读不回像素，拷出来是同样大小的空画布，图例、读数这些 DOM 里的字照旧在。
// 第一次渲染就出错、没有好画面可留时，退回「这个面板出错了」加「重新加载」。

type Props = { resetKey: unknown; children: ReactNode }
/** 出错前最后一次提交的画面：HTML、容器的排法（画面里的东西按它排在原来的位置）、最后一次好的时刻。 */
type Frozen = { html: string; display: string; direction: string; at: number }
type State = { error: Error | null; resetKey: unknown; frozen: Frozen | null }

/** 把画布换成同样大小的图（读得回像素的话）；去掉 id，免得页面里出现重复的 id。 */
function frozenHtml(host: HTMLElement): string {
  const copy = host.cloneNode(true) as HTMLElement
  const live = host.querySelectorAll('canvas')
  copy.querySelectorAll('canvas').forEach((canvas, index) => {
    const source = live[index]
    const box = source.getBoundingClientRect()
    const picture = canvas.ownerDocument.createElement('img')
    picture.className = source.className
    picture.style.cssText = source.style.cssText
    picture.style.width = `${box.width}px`
    picture.style.height = `${box.height}px`
    try {
      picture.src = source.toDataURL()
    } catch {
      // OffscreenCanvas 读不回像素：留一块同样大小的空位。
    }
    canvas.replaceWith(picture)
  })
  copy.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'))
  return copy.innerHTML
}

export class PanelBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey, frozen: null }
  private host = createRef<HTMLDivElement>()
  /** 最后一次没出错的提交的时刻。 */
  private committedAt = 0

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    log.error('panel', `面板出错：${error.message || error.name}`, {
      stack: error.stack,
      componentStack: info.componentStack,
    })
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { error: null, frozen: null, resetKey: props.resetKey }
  }

  /** 出错的这次提交：DOM 还没动，趁现在拷下最后一次的画面。 */
  getSnapshotBeforeUpdate(_props: Props, previous: State): Frozen | null {
    const host = this.host.current
    if (previous.error || !this.state.error || !host?.firstElementChild) return null
    const parent = host.parentElement
    const style = parent ? getComputedStyle(parent) : null
    return {
      html: frozenHtml(host),
      display: style?.display ?? 'flex',
      direction: style?.flexDirection ?? 'column',
      at: this.committedAt,
    }
  }

  componentDidUpdate(_props: Props, _previous: State, snapshot: Frozen | null) {
    // oxlint-disable-next-line react/no-did-update-set-state -- 画面只能在出错的这次提交之前拷（getSnapshotBeforeUpdate），拷到的东西要再渲染一次才摆得出来；只在出错转换那一次触发
    if (snapshot) this.setState({ frozen: snapshot })
    else if (!this.state.error) this.committedAt = Date.now()
  }

  componentDidMount() {
    this.committedAt = Date.now()
  }

  private reload = () => this.setState({ error: null, frozen: null })

  render() {
    const { error, frozen } = this.state
    if (!error)
      return (
        <div ref={this.host} className="kc-boundary">
          {this.props.children}
        </div>
      )
    if (frozen) return <FrozenPanel frozen={frozen} error={error} onReload={this.reload} />
    return <BrokenPanel error={error} onReload={this.reload} />
  }
}

function FrozenPanel({ frozen, error, onReload }: { frozen: Frozen; error: Error; onReload: () => void }) {
  const { t } = useLingui()
  return (
    <div className="kc-stale">
      <div
        className="kc-stale-frame"
        style={{ display: frozen.display, flexDirection: frozen.direction as 'row' | 'column' }}
        aria-hidden="true"
        inert
        dangerouslySetInnerHTML={{ __html: frozen.html }}
      />
      <StaleNote at={frozen.at} reason={error.message || error.name}>
        <Button onClick={onReload}>{t`重新加载`}</Button>
      </StaleNote>
    </div>
  )
}

function BrokenPanel({ error, onReload }: { error: Error; onReload: () => void }) {
  const { t } = useLingui()
  return (
    <PanelState tag={t`出错`} title={t`这个面板出错了`} actions={<Button onClick={onReload}>{t`重新加载`}</Button>}>
      <p>{error.message}</p>
    </PanelState>
  )
}
