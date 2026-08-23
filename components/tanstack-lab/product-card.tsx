'use client'

import { Component, type ErrorInfo, type ReactNode } from 'react'
import styles from './tanstack-lab.module.css'

export type ProductStatus = 'ready' | 'pending' | 'error'

export function ProductCard({
  name,
  maturity,
  status,
  evidence,
  children,
}: {
  name: string
  maturity: string
  status: ProductStatus
  evidence: string
  children: ReactNode
}) {
  const statusLabel = status === 'ready' ? '运行中' : status === 'pending' ? '等待中' : '已隔离错误'

  return (
    <article className={styles.card} data-product={name} data-runtime-status={status}>
      <header className={styles.cardHeader}>
        <div>
          <p className={styles.eyebrow}>TanStack {name}</p>
          <h2>{name}</h2>
        </div>
        <div className={styles.badges}>
          <span className={styles.maturity}>{maturity}</span>
          <span className={styles[status]} aria-live="polite">{statusLabel}</span>
        </div>
      </header>
      <p className={styles.evidence}>{evidence}</p>
      <div className={styles.cardBody}>{children}</div>
    </article>
  )
}

interface BoundaryProps {
  label: string
  children: ReactNode
}

interface BoundaryState {
  error: Error | null
  resetKey: number
}

export class LabErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, resetKey: 0 }

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[TanStackLab:${this.props.label}]`, error, info.componentStack)
  }

  reset = () => this.setState(({ resetKey }) => ({ error: null, resetKey: resetKey + 1 }))

  render() {
    if (!this.state.error) {
      return <div key={this.state.resetKey}>{this.props.children}</div>
    }

    return (
      <ProductCard
        name={this.props.label}
        maturity="实验能力"
        status="error"
        evidence="此产品的运行时异常已被限制在 compatibility lab 内。"
      >
        <p role="alert">{this.state.error.message || '未知运行时错误'}</p>
        <button type="button" className={styles.button} onClick={this.reset}>重试此产品</button>
      </ProductCard>
    )
  }
}
