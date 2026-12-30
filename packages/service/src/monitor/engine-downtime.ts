// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 服务端通知正文只有中文，同 watch-notices.ts */
// 面板每分钟记一个时刻。上次记录还在，只能证明监控中断，不能推断策略停过。
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { EngineState } from '../engines/engine-process.ts'

/** 依据：停摆时刻精确到分钟够人回头核对，再密只是多写盘。 */
export const ALIVE_EVERY_MS = 60_000

const clockText = (at: number) => new Date(at).toLocaleString('zh-CN', { hour12: false })

export function engineDowntime(options: {
  file: string
  now: () => number
  tell: (notice: { subject: string; detail: string }) => void
  log: (line: string) => void
  /** 还有面板起的引擎就绪着：状态不带连接号，旧连接迟到的 stopped 不能算到它头上。 */
  stillUp: () => boolean
}): { see(state: EngineState): void; stop(): void } {
  let lost: number | null = null
  try {
    const at = Number(readFileSync(options.file, 'utf8'))
    if (Number.isFinite(at) && at > 0) lost = at
  } catch {
    // 没有记录：上次是正常关的
  }
  let timer: ReturnType<typeof setInterval> | undefined

  const write = () => {
    try {
      writeFileSync(options.file, String(options.now()))
    } catch (error) {
      options.log(`记不下引擎在跑的时刻：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const forget = () => {
    clearInterval(timer)
    timer = undefined
    rmSync(options.file, { force: true })
  }

  return {
    see(state) {
      // 别处在跑这个状态目录的引擎（命令行看护接手了）：停没停过、停多久，面板都不知道，别猜
      if (state.elsewhere) {
        lost = null
        if (!options.stillUp()) forget()
        return
      }
      if (state.link === 'running') {
        if (lost !== null)
          options.tell({
            subject: '面板上次意外退出，策略状态不明，请核对',
            detail: `上次记录于 ${clockText(lost)}，本次恢复监控于 ${clockText(options.now())}`,
          })
        lost = null
        if (timer === undefined) {
          write()
          timer = setInterval(write, ALIVE_EVERY_MS)
          timer.unref?.()
        }
        return
      }
      // 网关断开时进程还在（带 pid）；起动中什么都还没发生
      if (state.link === 'starting' || (state.link === 'restarting' && state.pid !== undefined)) return
      // 停了、放弃了、掉线重起：面板都还活着，该说的已经说了
      if (timer !== undefined && !options.stillUp()) forget()
    },
    stop() {
      if (timer !== undefined) forget()
    },
  }
}
