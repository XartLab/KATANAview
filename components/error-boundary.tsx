'use client'

import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  label?: string
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      `[ErrorBoundary${this.props.label ? `:${this.props.label}` : ''}]`,
      error,
      info.componentStack,
    )
  }

  reset = () => this.setState({ error: null })

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div className="panel panel-error">
        <header className="panel-header">
          <md-icon aria-hidden="true">error</md-icon>
          <h2 className="md-typescale-label-large panel-title">面板出错</h2>
        </header>
        <div className="panel-body panel-error-body">
          <p className="md-typescale-body-small panel-error-message">
            {this.props.label ?? '此面板'} 渲染失败：{error.message || '未知错误'}
          </p>
          <md-filled-tonal-button onClick={this.reset}>
            <md-icon slot="icon">refresh</md-icon>
            重试
          </md-filled-tonal-button>
        </div>
      </div>
    )
  }
}
