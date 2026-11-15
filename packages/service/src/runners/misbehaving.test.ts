// SPDX-License-Identifier: AGPL-3.0-only
// 独立审（#2067）的回归测试：行为不端的运行器（fixtures/misbehaving-runner.mjs，手写 JSON-RPC）、装载时的校验、缓存的边界。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createResultCache } from './cache.ts'
import { createRunnerHost, sourceIdOf, type RunnerHost } from './host.ts'
import { runnerEntrySchema, type RunnerEntry } from './manifest.ts'
import type { Runner } from './runner.ts'
import { datasetPrefix, datasetsOf, MAX_DATASETS } from './table.ts'
import { sweepDir, trackDir } from './test-sweep.ts'

const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url))
// 同 runners.test.ts：起真进程，忙机器上默认 5 秒不够。
vi.setConfig({ testTimeout: 30_000 })
let dir: string
let log: string
let marker: string
let host: RunnerHost
let untrack: () => void

const entryOf = (patch: Record<string, unknown> = {}): RunnerEntry =>
  runnerEntrySchema.parse({
    id: 'raw',
    markets: ['XSHG'],
    command: process.execPath,
    args: ['misbehaving-runner.mjs', log],
    timeoutMs: 20_000,
    maxTotalMs: 60_000,
    concurrency: 2,
    ...patch,
  })
const load = async (patch: Record<string, unknown> = {}): Promise<Runner> => {
  await host.load(entryOf(patch), { packId: 'test', packDir: FIXTURES })
  const found = host.runners().find((one) => one.source === sourceIdOf('test', 'raw'))
  if (!found) throw new Error('not loaded')
  return found.runner
}
const logged = (kind: string): number[] =>
  readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith(`${kind} `))
    .map((line) => Number(line.split(' ')[1]))
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 20_000
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'katana-runners-misbehave-'))
  log = join(dir, 'log')
  marker = join(dir, 'marker')
  writeFileSync(log, '')
  untrack = trackDir(dir)
  host = createRunnerHost()
})
afterEach(async () => {
  await host.close()
  sweepDir(dir)
  untrack()
  rmSync(dir, { recursive: true, force: true })
})

describe('孙进程不留（独立审第 1 条）', () => {
  for (const mode of ['grandchild', 'grandchild-node', 'detached']) {
    for (const how of ['cancel', 'timeout', 'close'] as const) {
      it(`${mode} + ${how}：整棵进程树都退出`, async () => {
        const runner = await load(how === 'timeout' ? { timeoutMs: 3000, maxTotalMs: 3000 } : {})
        const job = runner.submit('test.t', { mode })
        const outcome = job.result.then(
          () => 'ok',
          (error: { code: string }) => error.code,
        )
        await until(() => logged('grand').length === 1, 'the grandchild')
        const [self] = logged('self').slice(-1)
        const [grand] = logged('grand')
        if (how === 'cancel') runner.cancel(job.id)
        if (how === 'close') await host.close()
        expect(await outcome).toBe({ cancel: 'cancelled', timeout: 'timeout', close: 'closed' }[how])
        await until(() => !alive(grand) && !alive(self), 'the process tree to exit')
      })
    }
  }

  it('不听 SIGTERM 的运行器最后被 SIGKILL', async () => {
    const runner = await load()
    const job = runner.submit('test.t', { mode: 'nosigterm' })
    await until(() => readFileSync(log, 'utf8').includes('nosigterm'), 'the runner to ignore SIGTERM')
    const [self] = logged('self').slice(-1)
    runner.cancel(job.id)
    await expect(job.result).rejects.toMatchObject({ code: 'cancelled' })
    expect(alive(self)).toBe(false)
  })
})

describe('总时长（独立审第 2 条）', () => {
  it('进度通知只能续 timeoutMs，到 maxTotalMs 照样杀', async () => {
    const runner = await load({ timeoutMs: 2000, maxTotalMs: 4000 })
    const started = Date.now()
    const job = runner.submit('test.t', { mode: 'foreverprogress' })
    await expect(job.result).rejects.toMatchObject({ code: 'timeout' })
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(alive(logged('self').slice(-1)[0])).toBe(false)
  })
})

describe('回复太大（独立审第 5 条）', () => {
  it('超过 10 MiB 的回复：原因写「reply larger than 10 MiB」，不是崩溃', { timeout: 30_000 }, async () => {
    const runner = await load()
    const job = runner.submit('test.t', { mode: 'big', n: 100_000 })
    await expect(job.result).rejects.toMatchObject({
      code: 'bad_result',
      message: expect.stringContaining('larger than 10 MiB'),
    })
    expect(runner.status('test.t')).toMatchObject({ state: 'failed', reason: { code: 'format_changed' } })
  })
})

describe('装载时重试（独立审第 8 条）', () => {
  it('第一次启动就退出：装载写失败，取数时重试成功，数据源变成可用', async () => {
    const runner = await load({ args: ['misbehaving-runner.mjs', log, marker] })
    expect(runner.failure()).toMatchObject({ code: 'start_failed' })
    const info = () => host.adapters.list()[0].info()
    expect(info()).toMatchObject({ state: 'unavailable', datasets: [] })
    let notified = 0
    host.adapters.watch(() => (notified += 1))
    const table = await runner.submit('test.t', { mode: 'ok' }).result
    expect(table.rows).toEqual([{ k: 'a', v: 1 }])
    expect(runner.failure()).toBeNull()
    expect(info()).toMatchObject({ state: 'ready' })
    expect(info().datasets?.map((spec) => spec.id)).toEqual(['test.t', 'test.u'])
    expect(notified).toBeGreaterThan(0)
  })

  it('回复不合约定（bad_result）这类确定性错误不重试：不再多起进程', async () => {
    const runner = await load({ cacheKey: { ttlMs: 1000, ignore: ['nope'] } })
    expect(runner.failure()).toMatchObject({ code: 'bad_result' })
    await expect(runner.submit('test.t', {}).result).rejects.toMatchObject({ code: 'bad_result' })
    expect(logged('self')).toHaveLength(1)
  })

  it('一直起不来：重试有次数，最后报原来的失败', async () => {
    const runner = await load({ command: join(dir, 'no-such-command') })
    await expect(runner.submit('test.t', {}).result).rejects.toMatchObject({ code: 'start_failed' })
  })
})

describe('缓存（独立审第 3、10 条与推测那一节）', () => {
  const big = (rows: number) => ({
    dataset: 'x.y',
    asOf: 1,
    availableAt: 2,
    source: { provider: 'p', fallback: false as const },
    rows: Array.from({ length: rows }, (_, index) => ({ k: 'x'.repeat(100), v: index })),
  })

  it('按字节限：放不下就丢最久没用的', () => {
    const cache = createResultCache(60_000)
    const entry = entryOf({ cacheKey: { ttlMs: 1000 } })
    for (const [index, rows] of [200, 200, 200].entries()) cache.put(`k${index}`, big(rows), {}, 0, 1000)
    // 一张表约 25 KB：60 KB 只放得下两张，最早的被挤掉。
    expect(entry.cacheKey).toBeDefined()
    expect(cache.get('k0', 0)).toBeNull()
    expect(cache.get('k2', 0)).not.toBeNull()
  })

  it('一张表自己就超过上限：不缓存，也不报错', () => {
    const cache = createResultCache(1000)
    cache.put('huge', big(500), {}, 0, 1000)
    expect(cache.get('huge', 0)).toBeNull()
  })

  it('默认全部参数进键：没列在 ignore 里的参数不同就是两条', async () => {
    const runner = await load({ cacheKey: { ttlMs: 60_000, ignore: ['z'] } })
    await runner.submit('test.t', { mode: 'ok', n: 1 }).result
    await runner.submit('test.t', { mode: 'ok', n: 2 }).result
    await runner.submit('test.t', { mode: 'ok', n: 2, z: 5 }).result
    expect(logged('self')).toHaveLength(1 + 2)
  })

  it('cacheKey 里写了 tool 没有的参数名：装载就报出来', async () => {
    const runner = await load({ cacheKey: { ttlMs: 1000, ignore: ['nope'] } })
    expect(runner.failure()).toMatchObject({ code: 'bad_result', message: expect.stringContaining('nope') })
  })

  it('请求的 asOf 在未来：数据不是定稿，不缓存；过去的 asOf 缓存', async () => {
    const runner = await load({ cacheKey: { ttlMs: 60_000 } })
    const future = Date.now() + 86_400_000
    await runner.submit('test.t', { mode: 'ok', asOf: future }).result
    await runner.submit('test.t', { mode: 'ok', asOf: future }).result
    expect(logged('self')).toHaveLength(1 + 2)
    await runner.submit('test.t', { mode: 'ok', asOf: 1000 }).result
    await runner.submit('test.t', { mode: 'ok', asOf: 1000 }).result
    expect(logged('self')).toHaveLength(1 + 2 + 1)
  })

  it('同一个等待者取消两次只算一次：别的共用者的任务不受牵连', async () => {
    const runner = await load({ cacheKey: { ttlMs: 60_000 } })
    const first = runner.submit('test.t', { mode: 'hang' })
    const second = runner.submit('test.t', { mode: 'hang' })
    await until(() => logged('self').length === 2, 'the shared job process')
    const [self] = logged('self').slice(-1)
    first.cancel()
    first.cancel()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(alive(self)).toBe(true)
    second.cancel()
    await expect(second.result).rejects.toMatchObject({ code: 'cancelled' })
    expect(alive(self)).toBe(false)
  })

  it('同一数据集另一份参数在跑时，缓存命中不把状态盖成完成', async () => {
    const runner = await load({ cacheKey: { ttlMs: 60_000 } })
    await runner.submit('test.t', { mode: 'ok', n: 1 }).result
    const running = runner.submit('test.t', { mode: 'hang', n: 2 })
    await until(() => logged('self').length === 3, 'the hanging job process')
    await runner.submit('test.t', { mode: 'ok', n: 1 }).result
    expect(runner.status('test.t').state).toBe('running')
    runner.cancel(running.id)
    await running.result.catch(() => {})
  })
})

describe('装载时校验（独立审第 4、7 条）', () => {
  const tool = (
    name: string,
    meta: Record<string, unknown>,
    inputSchema: Record<string, unknown> = { type: 'object' },
  ): Tool => ({ name, inputSchema, _meta: { 'katana/dataset': meta } }) as unknown as Tool
  const fields = [{ name: 'k', label: 'K', type: 'text', role: 'key' }]

  it('冒充标准数据集：编号是标准的，字段对不上就拒绝', () => {
    expect(() => datasetsOf('r', 'test', [tool('t', { id: 'cn.limitUp', name: 'x', fields })])).toThrow(/standard/)
  })

  it('非标准编号必须带扩展前缀', () => {
    expect(() => datasetsOf('r', 'demo-pack', [tool('t', { id: 'other.t', name: 'x', fields })])).toThrow(/demoPack\./)
    expect(datasetsOf('r', 'demo-pack', [tool('t', { id: 'demoPack.t', name: 'x', fields })])).toHaveLength(1)
  })

  it('包 id 不同，前缀就不同：x-1 与 x1 不再同一个前缀；能还原的保持小驼峰', () => {
    expect(datasetPrefix('demo-pack')).toBe('demoPack')
    expect(datasetPrefix('x1')).toBe('x1')
    expect(datasetPrefix('x-1')).not.toBe(datasetPrefix('x1'))
    expect(datasetPrefix('x-1')).toMatch(/^x1[0-9a-f]{8}$/)
    expect(() => datasetsOf('r', 'x-1', [tool('t', { id: 'x1.t', name: 'x', fields })])).toThrow(/must start with/)
    const ids = ['x-1', 'x1', 'x--1', 'x-', 'ab-c', 'a-bc', 'a-b-c', 'abc'].map(datasetPrefix)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('tool 数、inputSchema 大小、名字长度都在装载时给清楚的错', () => {
    const many = Array.from({ length: MAX_DATASETS + 1 }, (_, index) =>
      tool(`t${index}`, { id: `test.t${index}`, name: 'x', fields }),
    )
    expect(() => datasetsOf('r', 'test', many)).toThrow(/more than 256/)
    const heavy = { type: 'object', description: 'x'.repeat(100_000) }
    expect(() => datasetsOf('r', 'test', [tool('t', { id: 'test.t', name: 'x', fields }, heavy)])).toThrow(
      /inputSchema larger/,
    )
    expect(() => datasetsOf('r', 'test', [tool('t', { id: 'test.t', name: 'n'.repeat(101), fields })])).toThrow(
      /bad dataset description/,
    )
  })

  it('同一个扩展里两个运行器登记同一个非标准编号：第二个拒绝装载', async () => {
    await load()
    await expect(host.load(entryOf({ id: 'raw2' }), { packId: 'test', packDir: FIXTURES })).rejects.toThrow(
      /already provided/,
    )
  })

  it('数据源编号超长时截断并带哈希，不同的包不撞', () => {
    const a = sourceIdOf(`${'a'.repeat(70)}1`, 'r')
    const b = sourceIdOf(`${'a'.repeat(70)}2`, 'r')
    expect(a).not.toBe(b)
    expect(a.length).toBeLessThanOrEqual(64)
    expect(sourceIdOf('short', 'r')).toBe('ext-short-r')
  })
})
