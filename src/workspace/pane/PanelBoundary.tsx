// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Component, useLayoutEffect, useRef, type ErrorInfo, type ReactNode } from 'react'
import { log } from '../../logging/log'
import { PanelErrorState } from '../../panels/kit/PanelErrorState'
import { Button } from '../../ui/Button'
import { StaleNote } from '../../ui/StaleNote'

// 一个面板出错只坏它自己（照 Grafana 的面板、VS Code 的视图各自兜底；React 的错误边界）：面板主体渲染或 effect 里抛出的错误
// 停在这个面板里，别的面板与外壳照常。面板实例变了（换品种、改设置，resetKey 换了一个）自动再试一次。
// 错误照样由 React 打到控制台，另记一条进日志（来源 panel，#235）。
//
// 决策记录 0037：出错的这一格留着最后一次好的画面，顶上写「停在 14:32 · 原因」，不白屏。React 的错误边界一接住错误就卸掉整棵子树，
// 没法「不卸载」；这里在卸掉之前（getSnapshotBeforeUpdate，此时 DOM 还是上一次提交的样子）把这一格的 DOM 用 cloneNode 拷一份，
// 出错后把拷出来的节点原样摆上去（不能点、不读屏）。绝不把它序列化成 HTML 字符串再 innerHTML 解析回来：面板里有外部文字
// （Agent 的 Markdown 回复、新闻、svg），序列化再解析的结果和原来不保证一样（mutation XSS），inert 也挡不住解析时执行的 onerror。不靠「用上一次的 props 再渲染一遍」：面板从仓库里读的数据才是出错的原因时，那样会再抛一次。
// 限制：画在 OffscreenCanvas 上的画布（图表）读不回像素，拷出来是同样大小的空画布，图例、读数这些 DOM 里的字照旧在。
// 内存：每块读得到像素的画布拷成一个 dataURL（热力图这种大画布一块就是几 MB），只在出错以后留着；
// 点「重新加载」或 resetKey 换了，frozen 置空，拷出来的节点随之释放。
// 第一次渲染就出错、没有好画面可留时，退回「这个面板出错了」加「重新加载」。

type Props = { resetKey: unknown; children: ReactNode }
/** 出错前最后一次提交的画面：拷出来的节点、容器的排法（画面里的东西按它排在原来的位置）、最后一次好的时刻。 */
type Frozen = { nodes: Node[]; display: string; direction: string; at: number }
type State = { error: Error | null; resetKey: unknown; frozen: Frozen | null }

/** 拷出这一格的节点：画布换成同样大小的图（读得回像素的话）；去掉 id，免得页面里出现重复的 id。不经过 HTML 字符串。 */
export function freezeNodes(host: HTMLElement): Node[] {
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
  return Array.from(copy.childNodes)
}

/** 把拷出来的节点摆进冻结框（替换框里原有的）。 */
export function mountFrozen(frame: Pick<HTMLElement, 'replaceChildren'>, nodes: readonly Node[]): void {
  frame.replaceChildren(...nodes)
}

export class PanelBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey, frozen: null }
  private hostEl: HTMLDivElement | null = null
  private observer: MutationObserver | null = null
  /**
   * 被留下的画面最后一次真的变动的时刻：边界自己的提交，加上子树里的 DOM 变动（面板自己的状态、订阅引起的更新不经过边界的生命周期，
   * 所以用 MutationObserver 盯着）。画在 canvas 上的像素变动观察不到，只能算到这一格 DOM 最后一次变动。
   */
  private committedAt = 0

  private setHost = (element: HTMLDivElement | null) => {
    this.observer?.disconnect()
    this.observer = null
    this.hostEl = element
    if (element && typeof MutationObserver !== 'undefined') {
      this.observer = new MutationObserver(() => {
        this.committedAt = Date.now()
      })
      this.observer.observe(element, { subtree: true, childList: true, attributes: true, characterData: true })
    }
  }

  componentWillUnmount() {
    this.observer?.disconnect()
  }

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
    const host = this.hostEl
    // 观察器的回调是微任务，出错这次提交之前刚发生的变动可能还没回调：先取出来算上。
    if (this.observer && this.observer.takeRecords().length > 0) this.committedAt = Date.now()
    if (previous.error || !this.state.error || !host?.firstElementChild) return null
    const parent = host.parentElement
    const style = parent ? getComputedStyle(parent) : null
    return {
      nodes: freezeNodes(host),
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
        <div ref={this.setHost} className="kc-boundary">
          {this.props.children}
        </div>
      )
    if (frozen) return <FrozenPanel frozen={frozen} error={error} onReload={this.reload} />
    return <BrokenPanel error={error} onReload={this.reload} />
  }
}

function FrozenPanel({ frozen, error, onReload }: { frozen: Frozen; error: Error; onReload: () => void }) {
  const { t } = useLingui()
  const frame = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (frame.current) mountFrozen(frame.current, frozen.nodes)
  }, [frozen.nodes])
  return (
    <div className="kc-stale">
      <StaleNote at={frozen.at} reason={error.message || error.name}>
        <Button onClick={onReload}>{t`重新加载`}</Button>
      </StaleNote>
      <div
        ref={frame}
        className="kc-stale-frame"
        style={{ display: frozen.display, flexDirection: frozen.direction as 'row' | 'column' }}
        aria-hidden="true"
        inert
      />
    </div>
  )
}

function BrokenPanel({ error, onReload }: { error: Error; onReload: () => void }) {
  const { t } = useLingui()
  return (
    <PanelErrorState
      tag={t`出错`}
      title={t`这个面板出错了`}
      detail={error.message}
      retryLabel={t`重新加载`}
      onRetry={onReload}
    />
  )
}
