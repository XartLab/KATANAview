// SPDX-License-Identifier: AGPL-3.0-only
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  createEngineConnections,
  createEngineSupervisor,
  engineCommand,
  MAX_QUICK_EXITS,
  RESTART_BASE_MS,
  SETTLE_MS,
  STOP_GRACE_MS,
  type ChildLike,
  type Timers,
} from './engine-process.ts'

class FakeChild extends EventEmitter implements ChildLike {
  readonly stderr = new EventEmitter()
  readonly pid: number
  constructor(pid: number) {
    super()
    this.pid = pid
  }
  kill() {
    return true
  }
  exit(code: number | null, signal: NodeJS.Signals | null = null) {
    this.emit('exit', code, signal)
  }
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

/** 手摇的钟：timers 记在表里，advance 到点就跑。 */
function clock() {
  let at = 0
  let seq = 0
  const queue = new Map<number, { due: number; run: () => void }>()
  const timers: Timers = {
    set: (run, ms) => {
      seq += 1
      queue.set(seq, { due: at + ms, run })
      return seq
    },
    clear: (handle) => void queue.delete(handle as number),
  }
  const advance = async (ms: number) => {
    const end = at + ms
    for (;;) {
      const next = [...queue].filter(([, item]) => item.due <= end).sort((a, b) => a[1].due - b[1].due)[0]
      if (!next) break
      queue.delete(next[0])
      at = next[1].due
      next[1].run()
      await flush()
    }
    at = end
    await flush()
  }
  return { timers, now: () => at, advance, pending: () => queue.size }
}

function harness() {
  const c = clock()
  const children: FakeChild[] = []
  const calls: { command: string; args: readonly string[]; cwd: string }[] = []
  const kills: [number, NodeJS.Signals][] = []
  const supervisor = createEngineSupervisor({
    timers: c.timers,
    now: c.now,
    hasUv: () => true,
    spawn: (command, args, cwd) => {
      calls.push({ command, args, cwd })
      const child = new FakeChild(100 + children.length)
      children.push(child)
      return child
    },
    killTree: (child, signal) => kills.push([child.pid!, signal]),
  })
  return { ...c, supervisor, children, calls, kills }
}

const settings = { folder: '/k-atana' }

describe('引擎进程的看护', () => {
  it('命令：默认 uv run python，没装 uv 用 python；没填 toml 只传 --config（k-atana 用自己的默认位置），相对路径按文件夹算', () => {
    expect(engineCommand(settings, () => true)).toEqual({
      command: 'uv',
      args: ['run', 'python', join('scripts', 'katana.py'), 'engine', '--config'],
    })
    expect(engineCommand({ ...settings, config: 'my.toml', python: ' py -3.13 ' }, () => true)).toEqual({
      command: 'py',
      args: ['-3.13', join('scripts', 'katana.py'), 'engine', '--config', join('/k-atana', 'my.toml')],
    })
    expect(engineCommand(settings, () => false).command).toBe('python')
    // 完整解释器路径（Windows 常带空格）整段当一条命令，不按空格切
    expect(engineCommand({ ...settings, python: process.execPath }, () => false).command).toBe(process.execPath)
  })

  it('起在 k-atana 文件夹里；活过一段时间才算 running', async () => {
    const h = harness()
    h.supervisor.start(settings)
    expect(h.calls[0]!.cwd).toBe('/k-atana')
    expect(h.supervisor.state().link).toBe('starting')
    await h.advance(SETTLE_MS)
    expect(h.supervisor.state()).toEqual({ link: 'running', pid: 100 })
  })

  it('退出了按退避重启（1、2、4 秒），原因是最后几行 stderr；活稳了退避从头算', async () => {
    const h = harness()
    h.supervisor.start(settings)
    h.children[0]!.stderr.emit('data', Buffer.from('a\nb\nc\nModuleNotFoundError: nautilus_trader\n'))
    h.children[0]!.exit(1)
    expect(h.supervisor.state()).toEqual({
      link: 'restarting',
      reason: 'b\nc\nModuleNotFoundError: nautilus_trader',
    })
    await h.advance(RESTART_BASE_MS - 1)
    expect(h.children).toHaveLength(1)
    await h.advance(1)
    expect(h.children).toHaveLength(2)
    h.children[1]!.exit(1)
    await h.advance(2 * RESTART_BASE_MS)
    expect(h.children).toHaveLength(3)
    h.children[2]!.exit(1)
    await h.advance(4 * RESTART_BASE_MS - 1)
    expect(h.children).toHaveLength(3)
    await h.advance(1)
    expect(h.children).toHaveLength(4)
    await h.advance(SETTLE_MS + 10)
    expect(h.supervisor.state().link).toBe('running')
    h.children[3]!.exit(0)
    await h.advance(RESTART_BASE_MS)
    expect(h.children).toHaveLength(5)
  })

  it('连着几次一起来就退出：算起不来（failed），不再重启', async () => {
    const h = harness()
    h.supervisor.start(settings)
    for (let index = 0; index < MAX_QUICK_EXITS; index += 1) {
      h.children.at(-1)!.exit(2)
      await h.advance(RESTART_BASE_MS * 2 ** index)
    }
    expect(h.supervisor.state().link).toBe('failed')
    expect(h.children).toHaveLength(MAX_QUICK_EXITS)
    expect(h.pending()).toBe(0)
  })

  it('命令不存在：failed，不重启', async () => {
    const h = harness()
    h.supervisor.start(settings)
    h.children[0]!.emit('error', new Error('spawn uv ENOENT'))
    expect(h.supervisor.state()).toEqual({ link: 'failed', reason: 'uv: spawn uv ENOENT' })
    await h.advance(60_000)
    expect(h.children).toHaveLength(1)
  })

  it('停：先 SIGTERM，宽限后还没走才 SIGKILL；停了不再重启', async () => {
    const h = harness()
    h.supervisor.start(settings)
    const stopping = h.supervisor.stop()
    expect(h.kills).toEqual([[100, 'SIGTERM']])
    await h.advance(STOP_GRACE_MS)
    expect(h.kills).toEqual([
      [100, 'SIGTERM'],
      [100, 'SIGKILL'],
    ])
    h.children[0]!.exit(null, 'SIGKILL')
    await stopping
    expect(h.supervisor.state().link).toBe('stopped')
    await h.advance(60_000)
    expect(h.children).toHaveLength(1)
  })

  it('停还没收完又启动：等旧进程走了才起新的，旧的那次停不盖掉新状态（#3198 一键起停）', async () => {
    const h = harness()
    h.supervisor.start({ folder: '/k' })
    const stopping = h.supervisor.stop()
    h.supervisor.start({ folder: '/k' })
    await flush()
    expect(h.children).toHaveLength(1)
    h.children[0]!.exit(null, 'SIGTERM')
    await stopping
    await flush()
    expect(h.children).toHaveLength(2)
    expect(h.supervisor.state().link).toBe('starting')
  })

  it('停在退避中：等着的那次重启取消', async () => {
    const h = harness()
    h.supervisor.start(settings)
    h.children[0]!.exit(1)
    await h.supervisor.stop()
    await h.advance(60_000)
    expect(h.children).toHaveLength(1)
    expect(h.supervisor.state().link).toBe('stopped')
  })
})

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function katanaFolder() {
  const dir = mkdtempSync(join(tmpdir(), 'engine-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'scripts'))
  mkdirSync(join(dir, 'config'))
  writeFileSync(join(dir, 'scripts', 'katana.py'), '')
  writeFileSync(join(dir, 'config', 'engine.toml'), '')
  return dir
}

function fakeSupervisor() {
  const log: string[] = []
  let link: 'idle' | 'starting' | 'stopped' = 'idle'
  return {
    log,
    make: () => ({
      start: (next: { folder: string }) => {
        log.push(`start ${next.folder}`)
        link = 'starting'
      },
      stop: async () => {
        log.push('stop')
        link = 'stopped'
      },
      state: () => ({ link }),
    }),
  }
}

describe('策略引擎连接的管理接口', () => {
  it('存之前查文件夹：没有 scripts/katana.py、填了的 engine.toml 不在都 422 并指回字段', async () => {
    const folder = katanaFolder()
    const { admin } = createEngineConnections()
    expect((await admin.put('e1', { provider: 'engine', folder: join(folder, 'nope') })).body).toMatchObject({
      field: 'folder',
    })
    expect((await admin.put('e1', { provider: 'engine', folder, config: 'missing.toml' })).body).toMatchObject({
      field: 'config',
    })
    expect(admin.get('e1')).toBeNull()
    expect(
      (await admin.put('e1', { provider: 'engine', env: 'live', folder, config: 'config/engine.toml' })).status,
    ).toBe(200)
    expect((await admin.put('e1', { provider: 'engine', env: 'live', folder })).status).toBe(200)
    expect(admin.get('e1')).toMatchObject({ id: 'e1', provider: 'engine', link: 'stopped', connected: false })
  })

  it('连上、改设置重起之前，把连接里的 OKX 密钥写进 k-atana 的约定文件（#3198 判据 2）', async () => {
    const folder = katanaFolder()
    const records = [{ env: 'demo', apiKey: 'k', apiSecret: 's', apiPassphrase: 'p' }] as const
    const fake = fakeSupervisor()
    const engines = createEngineConnections({ supervisor: fake.make, okxSecrets: () => records })
    await engines.admin.put('e1', { provider: 'engine', env: 'live', folder })
    engines.channel.connect('e1')
    const target = join(folder, 'DATA', 'secrets', 'okx-demo.toml')
    expect(readFileSync(target, 'utf8')).toContain('api_key = "k"')
    // 在跑的改设置：重起之前再同步一次
    await engines.admin.put('e1', { provider: 'engine', env: 'live', folder, config: 'config/engine.toml' })
    expect(readFileSync(target, 'utf8')).toContain('api_key = "k"')
  })
  it('连上就起进程、断开就停；同一时间只跑一个；设置落盘，重启服务后还在', async () => {
    const folder = katanaFolder()
    const dataDir = katanaFolder()
    const fake = fakeSupervisor()
    const engines = createEngineConnections({ dataDir, supervisor: fake.make })
    await engines.admin.put('e1', { provider: 'engine', folder })
    await engines.admin.put('e2', { provider: 'engine', folder })
    expect(engines.channel.connect('e1')).toMatchObject({ connected: true, link: 'starting' })
    expect(fake.log).toEqual([`start ${folder}`])
    expect(engines.admin.connect('e2').status).toBe(409)
    engines.channel.disconnect('e1')
    expect(fake.log.at(-1)).toBe('stop')
    expect(createEngineConnections({ dataDir }).admin.get('e1')).toMatchObject({ id: 'e1' })
  })

  it('断开后马上再连上：旧进程走了起新的，不停在 stopped（#3198 一键起停）', async () => {
    const folder = katanaFolder()
    const h = harness()
    const engines = createEngineConnections({ dataDir: katanaFolder(), supervisor: () => h.supervisor })
    await engines.admin.put('e1', { provider: 'engine', folder })
    engines.channel.connect('e1')
    engines.channel.disconnect('e1')
    engines.channel.connect('e1')
    h.children[0]!.exit(null, 'SIGTERM')
    await flush()
    expect(h.children).toHaveLength(2)
    expect(engines.admin.get('e1')).toMatchObject({ connected: true, link: 'starting' })
  })

  it('删掉连接：停进程、删设置', async () => {
    const folder = katanaFolder()
    const fake = fakeSupervisor()
    const engines = createEngineConnections({ supervisor: fake.make })
    await engines.admin.put('e1', { provider: 'engine', folder })
    engines.channel.connect('e1')
    await engines.admin.delete('e1')
    expect(fake.log.at(-1)).toBe('stop')
    expect(engines.admin.get('e1')).toBeNull()
    expect(engines.channel.connect('e1')).toBeNull()
  })
})

describe('真起一个进程', () => {
  const until = async (check: () => boolean) => {
    for (let index = 0; index < 100 && !check(); index += 1) await new Promise((resolve) => setTimeout(resolve, 20))
  }
  it('stderr 最后几行进原因、退出后进重启；停掉以后进程组没了', async () => {
    const folder = katanaFolder()
    // 用 node 当「python」：katana.py 里写的是 JS，只为了起一个真子进程
    writeFileSync(
      join(folder, 'scripts', 'katana.py'),
      "process.stderr.write('config not found\\n'); process.exit(3)\n",
    )
    const supervisor = createEngineSupervisor({ hasUv: () => false })
    supervisor.start({ folder, python: process.execPath })
    await until(() => supervisor.state().link === 'restarting')
    expect(supervisor.state()).toEqual({ link: 'restarting', reason: 'config not found' })
    await supervisor.stop()
    expect(supervisor.state().link).toBe('stopped')
  })

  it('一直在跑的进程：停的时候整组收掉', async () => {
    const folder = katanaFolder()
    writeFileSync(join(folder, 'scripts', 'katana.py'), 'setInterval(() => {}, 1000)\n')
    const supervisor = createEngineSupervisor({ hasUv: () => false })
    supervisor.start({ folder, python: process.execPath })
    const pid = supervisor.state().pid!
    expect(pid).toBeGreaterThan(0)
    await supervisor.stop()
    expect(() => process.kill(pid, 0)).toThrow()
  })
})
