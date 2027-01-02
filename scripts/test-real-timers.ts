// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, vi } from 'vite-plus/test'

// shared 那组的测试文件共用一个进程：前一个文件换了全局定时器没还原，后一个文件里的 setTimeout 就永远不响，
// 每条用例都等到 90 秒超时，整路单测被 CI 掐断，报红的还是无辜的那个文件（PR #3905 两次）。
// 所以：每个文件收尾时查一遍，没还原的文件自己红；开跑前再按最初的原件摆回去。
const NAMES = [
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'setImmediate',
  'clearImmediate',
  'queueMicrotask',
  'Date',
  'performance',
] as const

const KEY = Symbol.for('katanaview.test.real-timers')
const store = globalThis as typeof globalThis & { [KEY]?: Map<string, unknown> }
const globals = globalThis as unknown as Record<string, unknown>

vi.useRealTimers()
const real = (store[KEY] ??= new Map(NAMES.map((name) => [name, globals[name]])))

const restore = () => {
  const changed = NAMES.filter((name) => globals[name] !== real.get(name))
  for (const name of changed)
    Object.defineProperty(globalThis, name, { value: real.get(name), configurable: true, writable: true })
  return changed
}

restore()

afterAll(() => {
  const changed = restore()
  vi.useRealTimers()
  if (changed.length)
    throw new Error(
      `这个测试文件换了 ${changed.join('、')} 没还原，同一进程里后面的文件会卡死。在 afterEach 里写 vi.useRealTimers()、vi.unstubAllGlobals() 或 vi.restoreAllMocks()。`,
    )
})
