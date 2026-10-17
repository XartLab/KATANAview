// SPDX-License-Identifier: AGPL-3.0-only
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { log } from '../logging/log'
import { PanelState } from '../panels/kit/PanelState'
import { Button } from '../ui/Button'

// 一个面板出错只坏它自己（照 Grafana 的面板、VS Code 的视图各自兜底；React 的错误边界）：面板主体渲染或 effect 里抛出的错误
// 停在这个面板里，显示错误与「重新加载」，别的面板与外壳照常。面板实例变了（换品种、改设置，resetKey 换了一个）自动再试一次。
// 错误照样由 React 打到控制台，另记一条进日志（来源 panel，#235）。

type Props = { resetKey: unknown; children: ReactNode }
type State = { error: Error | null; resetKey: unknown }

export class PanelBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey }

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
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <PanelState
        tag="出错"
        title="这个面板出错了"
        actions={<Button onClick={() => this.setState({ error: null })}>重新加载</Button>}
      >
        <p>{this.state.error.message}</p>
      </PanelState>
    )
  }
}
