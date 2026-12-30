// SPDX-License-Identifier: AGPL-3.0-only
// k-atana#3881：面板被杀掉时引擎停了多久，下次起来补一条。
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { ALIVE_EVERY_MS, engineDowntime } from './engine-downtime.ts'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kv-down-'))
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

function open(stillUp: () => boolean = () => false) {
  const told: string[] = []
  const file = join(dir, 'engine-alive')
  const mark = engineDowntime({ file, now: () => Date.now(), tell: (n) => told.push(n.detail), log: () => {}, stillUp })
  return { mark, told, file }
}

describe('面板意外退出后的补记', () => {
  it('引擎在跑时面板被杀：下次引擎起来说一次', () => {
    const first = open()
    first.mark.see({ link: 'running' })
    vi.advanceTimersByTime(ALIVE_EVERY_MS * 3)
    vi.clearAllTimers() // 进程被杀：没人收尾
    vi.advanceTimersByTime(3_600_000)

    const second = open()
    second.mark.see({ link: 'starting' })
    expect(second.told).toHaveLength(0)
    second.mark.see({ link: 'running' })
    second.mark.see({ link: 'running' })
    expect(second.told).toHaveLength(1)
    expect(second.told[0]).not.toContain('停到')
  })

  it('正常关面板、人停引擎、引擎自己掉线：都不留记录', () => {
    for (const end of [
      (m: ReturnType<typeof open>['mark']) => m.stop(),
      (m: ReturnType<typeof open>['mark']) => m.see({ link: 'stopped' }),
      (m: ReturnType<typeof open>['mark']) => m.see({ link: 'restarting' }),
    ]) {
      const { mark, file } = open()
      mark.see({ link: 'running' })
      expect(existsSync(file)).toBe(true)
      end(mark)
      expect(existsSync(file)).toBe(false)
    }
  })

  it('命令行接着跑过：连接被引擎锁拒掉后，记录作废，以后起来不报停机', () => {
    const first = open()
    first.mark.see({ link: 'running' })
    vi.clearAllTimers() // 进程被杀

    const second = open()
    second.mark.see({ link: 'starting' })
    second.mark.see({ link: 'failed', elsewhere: true })
    expect(existsSync(second.file)).toBe(false)
    vi.advanceTimersByTime(4 * 24 * 3_600_000)
    second.mark.see({ link: 'running' })
    expect(second.told).toHaveLength(0)
    second.mark.stop()
  })

  it('旧连接迟到的 stopped：另一个引擎还在跑，记录不删', () => {
    let up = true
    const { mark, file } = open(() => up)
    mark.see({ link: 'running' })
    mark.see({ link: 'stopped' })
    expect(existsSync(file)).toBe(true)
    up = false
    mark.see({ link: 'stopped' })
    expect(existsSync(file)).toBe(false)
  })

  it('网关断开时进程还在，记录照旧', () => {
    const { mark, file } = open()
    mark.see({ link: 'running' })
    mark.see({ link: 'restarting', pid: 1 })
    expect(existsSync(file)).toBe(true)
    mark.stop()
  })
})
