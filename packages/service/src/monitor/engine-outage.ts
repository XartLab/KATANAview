// SPDX-License-Identifier: AGPL-3.0-only
// 面板起的引擎掉线时推什么（k-atana#3881）：一次掉线只说一次，重起的循环不刷屏；真放弃了要说「停了」；
// 被别处接手（引擎锁拒掉）不算停。网关断开时引擎进程还在（状态带 pid），不算引擎退出。
import type { EngineState } from '../engines/engine-process.ts'

export function engineOutage(): (state: EngineState) => { subject: string; detail: string } | null {
  let up = false
  let down = false
  return (state) => {
    if (state.link === 'running') {
      up = true
      down = false
      return null
    }
    if (state.link === 'stopped' || state.link === 'idle') {
      up = false
      down = false
      return null
    }
    const exited = state.link === 'failed' || (state.link === 'restarting' && state.pid === undefined)
    if (!exited || (!up && !down)) return null
    const first = up
    up = false
    down = state.link === 'restarting'
    if (state.elsewhere) return null
    const detail = state.reason ?? ''
    if (state.link === 'failed') return { subject: '引擎停了，没能重新拉起', detail }
    return first ? { subject: '引擎异常退出，正在重新拉起', detail } : null
  }
}
