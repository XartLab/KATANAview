// SPDX-License-Identifier: AGPL-3.0-only
import { EventEmitter } from 'node:events'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, startFakeEngine } from '../dev/fake-engine.ts'
import {
  createEngineConnections,
  createEngineSupervisor,
  engineCommand,
  MAX_QUICK_EXITS,
  RESTART_BASE_MS,
  SETTLE_MS,
  STAGE_TIMEOUT_MS,
  RESTART_MAX_MS,
  STOP_GRACE_MS,
  type ChildLike,
  type Timers,
} from './engine-process.ts'
import { createEngineBridge } from './nautilus-bridge.ts'

class FakeChild extends EventEmitter implements ChildLike {
  readonly stderr = new EventEmitter()
  /** 写进 stdin 的行。 */
  readonly written: string[] = []
  readonly stdin = { write: (line: string) => this.written.push(line), on: () => {} }
  readonly pid: number
  constructor(pid: number) {
    super()
    this.pid = pid
  }
  kill() {
    return true
  }
  say(line: string) {
    this.stderr.emit('data', Buffer.from(line + '\n'))
  }
  ready() {
    this.say('KATANA-ENGINE-READY')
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

function harness(treeAlive: () => boolean | undefined = () => false, fresh = () => false, killed?: boolean) {
  const c = clock()
  const children: FakeChild[] = []
  const calls: { command: string; args: readonly string[]; cwd: string }[] = []
  const kills: [number, NodeJS.Signals][] = []
  const supervisor = createEngineSupervisor({
    treeAlive,
    fresh,
    timers: c.timers,
    now: c.now,
    hasUv: () => true,
    spawn: (command, args, cwd) => {
      calls.push({ command, args, cwd })
      const child = new FakeChild(100 + children.length)
      children.push(child)
      return child
    },
    killTree: (child, signal) => {
      kills.push([child.pid!, signal])
      return killed
    },
  })
  return { ...c, supervisor, children, calls, kills }
}

const settings = { folder: '/k-atana' }

describe('引擎进程的看护', () => {
  it.each([
    [true, false, 'worker'],
    [undefined, true, 'worker'],
    [undefined, false, 'unknown'],
    [false, true, 'worker'],
    [false, false, 'stopped'],
  ] as const)('启动器先退再关，进程树 %s、心跳 %s，报告 %s', async (tree, fresh, expected) => {
    const h = harness(
      () => tree,
      () => fresh,
    )
    h.supervisor.start(settings)
    h.children[0]!.ready()
    h.children[0]!.exit(1)
    await h.supervisor.stop()
    expect(h.supervisor.state().link).toBe(expected)
  })

  it.each([
    [true, 'stopped'],
    [false, 'unknown'],
  ] as const)('Windows 查不了进程树：taskkill 全部成功 %s，正常停机报告 %s', async (killed, expected) => {
    const h = harness(
      () => undefined,
      () => false,
      killed,
    )
    h.supervisor.start(settings)
    h.children[0]!.ready()
    const stopping = h.supervisor.stop()
    h.children[0]!.exit(0)
    await stopping
    expect(h.supervisor.state().link).toBe(expected)
  })

  it('退出应用：先停引擎、紧接着关桥，末帧还新也报已停，不误报仍在运行', async () => {
    const fake = await startFakeEngine()
    const bridge = createEngineBridge({ url: fake.url })
    try {
      bridge.watch(() => {})
      fake.push(bridgeFrame())
      await vi.waitFor(() => expect(bridge.fresh()).toBe(true))
      const h = harness(
        () => false,
        () => bridge.fresh(),
      )
      h.supervisor.start(settings)
      h.children[0]!.ready()
      // 顺序照 production.ts 的 sources.close
      const stopping = h.supervisor.stop()
      bridge.close()
      h.children[0]!.exit(0)
      await stopping
      expect(h.supervisor.state().link).toBe('stopped')
    } finally {
      bridge.close()
      await fake.close()
    }
  })

  it('启动器退出后保留工作进程，整组退出后才重新拉起', async () => {
    let alive = true
    const h = harness(() => alive)
    h.supervisor.start(settings)
    h.children[0]!.ready()
    h.children[0]!.exit(1)
    await h.advance(RESTART_BASE_MS)
    expect(h.supervisor.state().link).toBe('worker')
    expect(h.children).toHaveLength(1)
    alive = false
    await h.advance(2 * RESTART_BASE_MS)
    expect(h.children).toHaveLength(2)
  })

  it('关闭时只有启动器响应 TERM，工作进程仍在，不能报停', async () => {
    const h = harness(() => true)
    h.supervisor.start(settings)
    h.children[0]!.ready()
    const stopping = h.supervisor.stop()
    h.children[0]!.exit(0)
    await h.advance(STOP_GRACE_MS)
    await stopping
    expect(h.supervisor.state().link).toBe('worker')
  })

  it('启动中带着走到哪一步；从没就绪过的连接失败直接报原因，不重试五轮', async () => {
    const h = harness()
    h.supervisor.start(settings)
    h.children[0]!.say('KATANA-STAGE account')
    expect(h.supervisor.state()).toMatchObject({ link: 'starting', stage: 'account' })
    h.children[0]!.say('KATANA-STAGE node')
    h.children[0]!.say('KATANA-ENGINE-FAILED 节点没跑起来: ws://127.0.0.1:1 没连上')
    expect(h.supervisor.state()).toEqual({ link: 'failed', reason: '节点没跑起来: ws://127.0.0.1:1 没连上' })
    expect(h.kills).toEqual([[100, 'SIGTERM']])
    h.children[0]!.exit(1)
    await h.advance(60_000)
    expect(h.children).toHaveLength(1)
    expect(h.supervisor.state().link).toBe('failed')
  })

  it('就绪过以后重启时连不上，照旧退避重试', async () => {
    const h = harness()
    h.supervisor.start(settings)
    h.children[0]!.ready()
    await h.advance(SETTLE_MS)
    h.children[0]!.exit(1)
    await h.advance(RESTART_BASE_MS)
    h.children[1]!.say('KATANA-ENGINE-FAILED 节点没跑起来')
    expect(h.supervisor.state().link).not.toBe('failed')
  })

  it('跑起来过、重启时卡在某一步：只杀进程，继续按退避重试（引擎还管着仓位）', async () => {
    const h = harness()
    h.supervisor.start(settings)
    h.children[0]!.ready()
    await h.advance(SETTLE_MS)
    h.children[0]!.exit(1)
    await h.advance(RESTART_BASE_MS)
    h.children[1]!.say('KATANA-STAGE gateway')
    await h.advance(STAGE_TIMEOUT_MS)
    expect(h.kills).toEqual([[101, 'SIGTERM']])
    expect(h.supervisor.state().link).not.toBe('failed')
    // 不理 SIGTERM 的补 SIGKILL；其间再报步骤也不能把这只闹钟顶掉。
    h.children[1]!.say('KATANA-STAGE node')
    await h.advance(STOP_GRACE_MS)
    expect(h.kills).toEqual([
      [101, 'SIGTERM'],
      [101, 'SIGKILL'],
    ])
    h.children[1]!.exit(null, 'SIGKILL')
    expect(h.supervisor.state()).toMatchObject({ link: 'restarting', reason: expect.stringContaining('启动网关') })
    await h.advance(RESTART_MAX_MS)
    expect(h.children).toHaveLength(3)
  })

  it('跑起来过的引擎连续卡步超过上限仍一直退避重试', async () => {
    const h = harness()
    h.supervisor.start(settings)
    h.children[0]!.ready()
    await h.advance(SETTLE_MS)
    h.children[0]!.exit(1)
    for (let i = 1; i <= MAX_QUICK_EXITS * 2; i += 1) {
      await h.advance(RESTART_MAX_MS)
      const child = h.children[i]!
      child.say('KATANA-STAGE node')
      await h.advance(STAGE_TIMEOUT_MS)
      child.exit(null, 'SIGTERM')
      expect(h.supervisor.state().link).toBe('restarting')
    }
    await h.advance(RESTART_MAX_MS)
    expect(h.children).toHaveLength(MAX_QUICK_EXITS * 2 + 2)
  })

  it('卡在某一步超时算起不来；没报过步骤（uv 装依赖）不计时；就绪了不计时', async () => {
    const h = harness()
    h.supervisor.start(settings)
    await h.advance(STAGE_TIMEOUT_MS * 3)
    expect(h.supervisor.state().link).toBe('starting')
    h.children[0]!.say('KATANA-STAGE gateway')
    await h.advance(STAGE_TIMEOUT_MS)
    expect(h.supervisor.state()).toMatchObject({ link: 'failed', reason: expect.stringContaining('启动网关') })
    expect(h.kills).toEqual([[100, 'SIGTERM']])

    const ok = harness()
    ok.supervisor.start(settings)
    ok.children[0]!.say('KATANA-STAGE node')
    ok.children[0]!.ready()
    await ok.advance(STAGE_TIMEOUT_MS * 2)
    expect(ok.supervisor.state().link).toBe('running')
  })

  it('命令：默认 uv run python，没装 uv 用 python；没填 toml 只传 --config（k-atana 用自己的默认位置），相对路径按文件夹算', () => {
    expect(engineCommand(settings, () => true)).toEqual({
      command: 'uv',
      args: ['run', 'python', join('scripts', 'katana.py'), 'engine', '--credentials-stdin', '--config'],
    })
    expect(engineCommand({ ...settings, config: 'my.toml', python: ' py -3.13 ' }, () => true)).toEqual({
      command: 'py',
      args: [
        '-3.13',
        join('scripts', 'katana.py'),
        'engine',
        '--credentials-stdin',
        '--config',
        join('/k-atana', 'my.toml'),
      ],
    })
    expect(engineCommand(settings, () => false).command).toBe('python')
    // 完整解释器路径（Windows 常带空格）整段当一条命令，不按空格切
    expect(engineCommand({ ...settings, python: process.execPath }, () => false).command).toBe(process.execPath)
  })

  it('起在 k-atana 文件夹里；引擎报就绪才算 running，活得再久没报也不算', async () => {
    const h = harness()
    h.supervisor.start(settings)
    expect(h.calls[0]!.cwd).toBe('/k-atana')
    expect(h.supervisor.state().link).toBe('starting')
    await h.advance(10 * SETTLE_MS)
    expect(h.supervisor.state().link).toBe('starting')
    // 半行不认，换行到了才算
    h.children[0]!.stderr.emit('data', Buffer.from('KATANA-ENGINE-'))
    expect(h.supervisor.state().link).toBe('starting')
    h.children[0]!.say('READY')
    expect(h.supervisor.state()).toEqual({ link: 'running', pid: 100 })
  })

  it('原因里不带颜色码与 INFO 行', () => {
    const h = harness()
    h.supervisor.start(settings)
    h.children[0]!.say('\u001b[31m网关没有就绪 (退出码 2)\u001b[0m')
    h.children[0]!.say('\u001b[32m2026-12-22\u001b[0m | \u001b[1mINFO    \u001b[0m | 引擎实际限额')
    h.children[0]!.say('2026-12-22T06:12:11Z [INFO] KATANA-001: Disposed')
    h.children[0]!.exit(1)
    expect(h.supervisor.state().reason).toBe('网关没有就绪 (退出码 2)')
  })

  it('网关掉线就不再显示在跑，原因照它说的；恢复了才回来', () => {
    const h = harness()
    h.supervisor.start(settings)
    h.children[0]!.say('KATANA-GATEWAY-UP')
    expect(h.supervisor.state().link).toBe('starting')
    h.children[0]!.ready()
    h.children[0]!.say('KATANA-GATEWAY-DOWN 网关进程退出 (退出码 3)')
    expect(h.supervisor.state()).toEqual({ link: 'restarting', reason: '网关进程退出 (退出码 3)', pid: 100 })
    h.children[0]!.say('KATANA-GATEWAY-UP')
    expect(h.supervisor.state()).toEqual({ link: 'running', pid: 100 })
  })

  it('每次都活得久却从不就绪（uta 起不来，引擎等够超时才退）：最后算起不来，不在跑与重启间来回', async () => {
    const h = harness()
    h.supervisor.start(settings)
    for (let index = 0; index < MAX_QUICK_EXITS; index += 1) {
      await h.advance(30_000)
      expect(h.supervisor.state().link).toBe('starting')
      h.children.at(-1)!.say('网关没有就绪')
      h.children.at(-1)!.exit(1)
      await h.advance(RESTART_BASE_MS * 2 ** index)
    }
    expect(h.supervisor.state()).toEqual({ link: 'failed', reason: '网关没有就绪' })
  })

  it('引擎要密钥：按环境把那一行写进它的 stdin，请求行不进原因；进程重起后再要一次再给', async () => {
    const c = clock()
    const children: FakeChild[] = []
    const asked: string[] = []
    const supervisor = createEngineSupervisor({
      timers: c.timers,
      now: c.now,
      hasUv: () => true,
      spawn: () => {
        const child = new FakeChild(100 + children.length)
        children.push(child)
        return child
      },
      killTree: () => {},
      credentials: (env) => {
        asked.push(env)
        return `line-${env}\n`
      },
    })
    supervisor.start(settings)
    children[0]!.say('KATANA-CREDENTIALS-REQUEST demo')
    expect(children[0]!.written).toEqual(['line-demo\n'])
    children[0]!.exit(1)
    expect(supervisor.state().reason).toBe('exited with 1')
    await c.advance(RESTART_BASE_MS)
    children[1]!.say('KATANA-CREDENTIALS-REQUEST demo')
    expect(children[1]!.written).toEqual(['line-demo\n'])
    expect(asked).toEqual(['demo', 'demo'])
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
    h.children[3]!.ready()
    expect(h.supervisor.state().link).toBe('running')
    await h.advance(SETTLE_MS + 10)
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
  it('改设置时没填的沿用：只改 Python 命令不丢本机撮合和 engine.toml；认不得的成交方式不收', async () => {
    const folder = katanaFolder()
    const dataDir = katanaFolder()
    const { admin } = createEngineConnections({ dataDir })
    await admin.put('e1', { provider: 'engine', folder, matching: 'sandbox' })
    await admin.put('e1', { provider: 'engine', python: 'py' })
    expect(admin.get('e1')).toMatchObject({ matching: 'sandbox' })
    expect(createEngineConnections({ dataDir }).admin.get('e1')).toMatchObject({ matching: 'sandbox' })
    expect((await admin.put('e1', { provider: 'engine', matching: 'paper?' })).status).toBe(422)
    expect(admin.get('e1')).toMatchObject({ matching: 'sandbox' })
    await admin.put('e1', { provider: 'engine', matching: 'config' })
    expect(admin.get('e1')).not.toHaveProperty('matching')
  })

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

  it('引擎要密钥：只交一个连接、只交它要的环境；有多个要人在设置里选', async () => {
    const folder = katanaFolder()
    const record = (id: string, env: 'demo' | 'live') => ({
      id,
      env,
      apiKey: `fake-key-${id}`,
      apiSecret: `fake-secret-${id}`,
      apiPassphrase: `fake-pass-${id}`,
      uid: `uid-${id}`,
    })
    let records = [record('d1', 'demo'), record('l1', 'live')]
    const reply = async (account: string | undefined, env: 'demo' | 'live') => {
      const children: FakeChild[] = []
      const engines = createEngineConnections({
        okxSecrets: () => records,
        supervisor: (given) =>
          createEngineSupervisor({
            ...given,
            hasUv: () => true,
            spawn: () => {
              const child = new FakeChild(100)
              children.push(child)
              return child
            },
            killTree: (child) => (child as FakeChild).exit(0),
          }),
      })
      await engines.admin.put('e1', { provider: 'engine', folder, ...(account ? { account } : {}) })
      engines.channel.connect('e1')
      children[0]!.say(`KATANA-CREDENTIALS-REQUEST ${env}`)
      await engines.close()
      return JSON.parse(children[0]!.written[0]!) as Record<string, string>
    }
    // 模拟盘只拿到模拟盘的那一个
    expect(await reply(undefined, 'demo')).toEqual({
      api_key: 'fake-key-d1',
      api_secret: 'fake-secret-d1',
      api_passphrase: 'fake-pass-d1',
      account_uid: 'uid-d1',
    })
    records = [...records, record('d2', 'demo')]
    expect((await reply(undefined, 'demo')).error).toContain('选一个')
    expect((await reply('d2', 'demo')).api_key).toBe('fake-key-d2')
    // 选的账户环境不对、或已经删了：不退回别的连接
    expect((await reply('l1', 'demo')).error).toContain('实盘账户')
    expect((await reply('gone', 'demo')).error).toContain('读不到')
    records = [{ ...record('d3', 'demo'), uid: undefined } as never]
    expect((await reply(undefined, 'demo')).error).toContain('UID')
    records = [record('l1', 'live')]
    expect((await reply(undefined, 'demo')).error).toContain('没有 OKX 模拟盘连接')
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

  it('断开 A 还没收完就连 B：A 收完发的 stopped 不盖掉 B 在跑（k-atana#3881 关应用前要问）', async () => {
    const folder = katanaFolder()
    const h = harness()
    const engines = createEngineConnections({
      dataDir: katanaFolder(),
      supervisor: (options) =>
        createEngineSupervisor({
          timers: h.timers,
          now: h.now,
          hasUv: () => true,
          spawn: () => {
            const child = new FakeChild(400 + h.children.length)
            h.children.push(child)
            return child
          },
          killTree: () => {},
          treeAlive: () => false,
          ...(options.onChange ? { onChange: options.onChange } : {}),
        }),
    })
    const seen: boolean[] = []
    engines.watch(() => seen.push(engines.live()))
    await engines.admin.put('e1', { provider: 'engine', folder })
    await engines.admin.put('e2', { provider: 'engine', folder })
    engines.channel.connect('e1')
    h.children[0]!.ready()
    engines.channel.disconnect('e1')
    engines.channel.connect('e2')
    h.children[0]!.exit(null, 'SIGTERM')
    await flush()
    expect(seen.at(-1)).toBe(true)
    engines.channel.disconnect('e2')
    h.children[1]!.exit(null, 'SIGTERM')
    await flush()
    expect(seen.at(-1)).toBe(false)
  })

  it('只有自己起的进程真就绪过才算面板管的引擎：被引擎锁拒掉的不算，推送归看护进程（k-atana#3881）', async () => {
    const folder = katanaFolder()
    const h = harness()
    const engines = createEngineConnections({
      dataDir: katanaFolder(),
      supervisor: (options) =>
        createEngineSupervisor({
          timers: h.timers,
          now: h.now,
          hasUv: () => true,
          spawn: () => {
            const child = new FakeChild(200 + h.children.length)
            h.children.push(child)
            return child
          },
          killTree: () => {},
          ...(options.onChange ? { onChange: options.onChange } : {}),
        }),
    })
    await engines.admin.put('e1', { provider: 'engine', folder })
    engines.channel.connect('e1')
    h.children[0]!.say('KATANA-ENGINE-FAILED 已经有引擎在跑')
    h.children[0]!.exit(2)
    await flush()
    expect(engines.managed()).toBe(false)
    engines.channel.disconnect('e1')
    engines.channel.connect('e1')
    await flush()
    h.children.at(-1)!.ready()
    expect([engines.managed(), engines.running()]).toEqual([true, true])
    engines.channel.disconnect('e1')
    expect(engines.managed()).toBe(false)
  })

  it('就绪过又崩了、重起被引擎锁拒掉：别处接手了，停止重试，不再算面板的', async () => {
    const h = harness()
    const seen: { link: string; elsewhere?: boolean }[] = []
    const supervisor = createEngineSupervisor({
      timers: h.timers,
      now: h.now,
      hasUv: () => true,
      spawn: () => {
        const child = new FakeChild(300 + h.children.length)
        h.children.push(child)
        return child
      },
      killTree: () => {},
      onChange: (state) => seen.push(state),
    })
    supervisor.start(settings)
    h.children[0]!.ready()
    h.children[0]!.exit(1)
    await h.advance(60_000)
    expect(h.children).toHaveLength(2)
    h.children[1]!.say('已经有引擎在跑 (进程号 4242), 状态目录 x: 先停掉它, 这个不起')
    h.children[1]!.exit(2)
    await h.advance(600_000)
    expect(h.children).toHaveLength(2)
    expect(seen.at(-1)).toMatchObject({ link: 'failed', elsewhere: true })
    expect(supervisor.state().reason).toContain('引擎由别处运行')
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

describe('先回测传给子进程的参数', () => {
  it('只带回测认识的参数：没有起引擎用的 --credentials-stdin', async () => {
    const folder = katanaFolder()
    // 解释器用 node，假的 katana.py 把收到的参数打回来
    writeFileSync(
      join(folder, 'scripts', 'katana.py'),
      'console.log(JSON.stringify({ metrics: {}, argv: process.argv.slice(2) }))',
    )
    const engines = createEngineConnections({ dataDir: folder })
    const saved = await engines.admin.put('e1', {
      provider: 'engine',
      folder,
      python: process.execPath,
      config: 'config/engine.toml',
    })
    expect(saved.status).toBe(200)
    const outcome = await new Promise<{ ok: boolean; result?: unknown }>((done) =>
      engines.backtest({ strategy: 'trend', instrument: 'BTC-USDT-SWAP', params: {} }, done),
    )
    await engines.close()
    const { argv } = (outcome as { result: { argv: string[] } }).result
    expect(argv.filter((arg) => !arg.startsWith('--params='))).toEqual([
      'backtest',
      '--strategy=trend',
      '--instrument=BTC-USDT-SWAP',
      '--config',
      join(folder, 'config', 'engine.toml'),
      '--actor=human',
      '--json',
    ])
  })

  it('选了本机模拟撮合：--config 指向服务写的那份，不落到引擎默认位置', async () => {
    const folder = katanaFolder()
    writeFileSync(
      join(folder, 'scripts', 'katana.py'),
      'console.log(JSON.stringify({ metrics: {}, argv: process.argv.slice(2) }))',
    )
    const engines = createEngineConnections({ dataDir: folder })
    await engines.admin.put('e1', { provider: 'engine', folder, python: process.execPath, matching: 'sandbox' })
    const outcome = await new Promise<{ ok: boolean; result?: unknown }>((done) =>
      engines.backtest({ strategy: 'dca', params: {} }, done),
    )
    await engines.close()
    const { argv } = (outcome as { result: { argv: string[] } }).result
    expect(argv[argv.indexOf('--config') + 1]).toBe(join(folder, 'engine', 'sandbox.toml'))
  })

  it('没填文件夹、用安装包自带的引擎：直接起 backtest.py，配置和状态目录跟起引擎时一样', async () => {
    const dataDir = katanaFolder()
    const root = join(dataDir, 'bundle')
    const scripts = join(root, 'k-atana', 'scripts', 'engine')
    mkdirSync(scripts, { recursive: true })
    const python =
      process.platform === 'win32' ? join(root, 'python', 'python.exe') : join(root, 'python', 'bin', 'python3')
    mkdirSync(dirname(python), { recursive: true })
    copyFileSync(process.execPath, python)
    if (process.platform !== 'win32') chmodSync(python, 0o755)
    writeFileSync(join(scripts, 'run_node.py'), '')
    writeFileSync(
      join(scripts, 'backtest.py'),
      'console.log(JSON.stringify({ metrics: {}, argv: process.argv.slice(2), state: process.env.KATANA_STATE_ROOT }))',
    )
    mkdirSync(join(dataDir, 'engine', 'workspace'), { recursive: true })
    writeFileSync(join(dataDir, 'engine', 'workspace', 'katana.toml'), '')
    const engines = createEngineConnections({ dataDir, bundle: root })
    await engines.admin.put('e1', { provider: 'engine' })
    const outcome = await new Promise<{ ok: boolean; message?: string; result?: unknown }>((done) =>
      engines.backtest({ strategy: 'dca', params: {} }, done),
    )
    await engines.close()
    expect(outcome.ok, outcome.message).toBe(true)
    const { argv, state } = (outcome as { result: { argv: string[]; state: string } }).result
    expect(argv[0]).toBe('--strategy=dca')
    expect(argv[argv.indexOf('--config') + 1]).toBe(join(dataDir, 'engine', 'engine.toml'))
    expect(state).toBe(join(dataDir, 'engine', 'state'))
  })
})

describe('风控记录放在哪', () => {
  const launchEnv = async (settings: { matching?: 'sandbox' }, bundle?: { root: string; dataDir: string }) => {
    const sandboxDir = mkdtempSync(join(tmpdir(), 'katana-risk-'))
    let env: NodeJS.ProcessEnv | undefined
    let child: FakeChild | undefined
    const supervisor = createEngineSupervisor({
      hasUv: () => true,
      sandboxDir,
      ...(bundle ? { bundle } : {}),
      spawn: (_command, _args, _cwd, given) => {
        env = given
        child = new FakeChild(1)
        return child
      },
      killTree: () => child?.emit('exit', 0, null),
    })
    supervisor.start({ folder: bundle ? '' : katanaFolder(), ...settings })
    await supervisor.stop()
    return { env: env ?? process.env, sandboxDir }
  }
  const bundle = () => {
    const root = mkdtempSync(join(tmpdir(), 'katana-bundle-'))
    const dataDir = join(root, 'data')
    mkdirSync(join(dataDir, 'workspace'), { recursive: true })
    writeFileSync(join(dataDir, 'workspace', 'katana.toml'), '')
    return { root, dataDir }
  }

  it('自带引擎连账户：用账户的风控目录；本机撮合：不碰它，记在自己的状态目录', async () => {
    vi.stubEnv('KATANA_RISK_DIR', join(tmpdir(), 'real-account-risk'))
    vi.stubEnv('KATANA_EXCEPTIONS', join(tmpdir(), 'real-exceptions.jsonl'))
    try {
      expect((await launchEnv({}, bundle())).env.KATANA_RISK_DIR).toBe(join(tmpdir(), 'real-account-risk'))
      for (const given of [undefined, bundle()]) {
        const { env, sandboxDir } = await launchEnv({ matching: 'sandbox' }, given)
        expect(env).not.toHaveProperty('KATANA_RISK_DIR')
        expect(env).not.toHaveProperty('KATANA_EXCEPTIONS')
        expect(env.KATANA_STATE_ROOT).toBe(join(sandboxDir, 'state-sandbox'))
      }
    } finally {
      vi.unstubAllEnvs()
    }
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

  it('密钥经真管道来回：子进程要、父进程给，收到才报就绪', async () => {
    const folder = katanaFolder()
    writeFileSync(
      join(folder, 'scripts', 'katana.py'),
      [
        "process.stderr.write('KATANA-CREDENTIALS-REQUEST demo\\n')",
        "process.stdin.once('data', (line) => {",
        "  if (JSON.parse(line).api_key === 'fake-key') process.stderr.write('KATANA-ENGINE-READY\\n')",
        '})',
        'setInterval(() => {}, 1000)',
      ].join('\n'),
    )
    const supervisor = createEngineSupervisor({
      hasUv: () => false,
      credentials: () => JSON.stringify({ api_key: 'fake-key' }) + '\n',
    })
    supervisor.start({ folder, python: process.execPath })
    await until(() => supervisor.state().link === 'running')
    expect(supervisor.state().link).toBe('running')
    await supervisor.stop()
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

describe('本机模拟撮合换端口（#3324）', () => {
  function withPort(chosen: number) {
    const dir = katanaFolder()
    const c = clock()
    const children: FakeChild[] = []
    const used: (number | null | 'release')[] = []
    const supervisor = createEngineSupervisor({
      timers: c.timers,
      now: c.now,
      hasUv: () => true,
      sandboxDir: dir,
      spawn: () => {
        const child = new FakeChild(100 + children.length)
        children.push(child)
        return child
      },
      killTree: (child) => (child as FakeChild).exit(null, 'SIGTERM'),
      bridgePort: {
        choose: async () => chosen,
        use: (port) => used.push(port),
        release: () => used.push('release'),
      },
    })
    const config = () => readFileSync(join(dir, 'sandbox.toml'), 'utf8')
    return { supervisor, children, used, config }
  }

  it('挑到别的端口：写进 sandbox.toml 的顶层，桥跟过去；停了放回', async () => {
    const h = withPort(50123)
    h.supervisor.start({ folder: '/k-atana', matching: 'sandbox' })
    expect(h.supervisor.state().link).toBe('starting')
    await flush()
    expect(h.config()).toContain('port = 50123\nbalance')
    expect(h.used).toEqual([50123])
    await h.supervisor.stop()
    expect(h.used).toEqual([50123, 'release'])
  })

  it('默认端口空着就不写 port；按 engine.toml 起的不挑端口', async () => {
    const h = withPort(47710)
    h.supervisor.start({ folder: '/k-atana', matching: 'sandbox' })
    await flush()
    expect(h.config()).not.toContain('port')
    const other = withPort(50123)
    other.supervisor.start({ folder: '/k-atana' })
    expect(other.children).toHaveLength(1)
    expect(other.used).toEqual([null])
  })

  it('k-atana 上下都没有 katana.toml：在撮合目录建工作区交给引擎；自己有的照原样用', () => {
    vi.stubEnv('KATANA_WORKSPACE', '')
    const envFor = (folder: string, dir = katanaFolder()) => {
      let env: NodeJS.ProcessEnv | undefined
      const supervisor = createEngineSupervisor({
        hasUv: () => true,
        sandboxDir: dir,
        spawn: (_command, _args, _cwd, given) => {
          env = given
          return new FakeChild(100)
        },
        killTree: (child) => (child as FakeChild).exit(null, 'SIGTERM'),
      })
      supervisor.start({ folder, matching: 'sandbox' })
      return { dir, env: env! }
    }
    const bare = envFor(katanaFolder())
    expect(bare.env.KATANA_WORKSPACE).toBe(join(bare.dir, 'workspace'))
    expect(readFileSync(join(bare.dir, 'workspace', 'katana.toml'), 'utf8')).toBe('version = 1\n')
    // 撮合目录里改过的工作区设置不重写
    const edited = 'version = 1\n[risk.drawdown]\nstop_pct = 10\n'
    writeFileSync(join(bare.dir, 'workspace', 'katana.toml'), edited)
    envFor(katanaFolder(), bare.dir)
    expect(readFileSync(join(bare.dir, 'workspace', 'katana.toml'), 'utf8')).toBe(edited)
    const own = katanaFolder()
    writeFileSync(join(own, 'katana.toml'), 'version = 1\n')
    expect(envFor(own).env.KATANA_WORKSPACE).toBe('')
    vi.unstubAllEnvs()
  })

  it('挑端口还没回来就停了：不起进程', async () => {
    const h = withPort(50123)
    h.supervisor.start({ folder: '/k-atana', matching: 'sandbox' })
    await h.supervisor.stop()
    await flush()
    expect(h.children).toHaveLength(0)
    expect(h.used).toEqual(['release'])
  })

  it('连接这一层：按桥配的端口挑，换了让桥跟过去，断开回到原地址', async () => {
    const busy = createServer()
    await new Promise<void>((resolve) => busy.listen(0, '127.0.0.1', resolve))
    const baseUrl = `ws://127.0.0.1:${(busy.address() as AddressInfo).port}`
    const moves: (string | null)[] = []
    const children: FakeChild[] = []
    const engines = createEngineConnections({
      dataDir: katanaFolder(),
      bridge: { baseUrl, moveTo: (url) => moves.push(url), attached: () => false },
      supervisor: (options) =>
        createEngineSupervisor({
          ...options,
          hasUv: () => true,
          spawn: () => {
            const child = new FakeChild(1)
            children.push(child)
            return child
          },
          killTree: (child) => (child as FakeChild).exit(null, 'SIGTERM'),
        }),
    })
    await engines.admin.put('e1', { provider: 'engine', folder: katanaFolder(), matching: 'sandbox' })
    engines.channel.connect('e1')
    await until(() => children.length === 1)
    expect(moves).toHaveLength(1)
    expect(moves[0]).toMatch(/^ws:\/\/127\.0\.0\.1:\d+$/)
    expect(moves[0]).not.toBe(baseUrl)
    engines.channel.disconnect('e1')
    await until(() => moves.length === 2)
    expect(moves[1]).toBeNull()
    await engines.close()
    busy.close()
  })

  it.each(['backtest', 'backtestRead'] as const)('换过端口以后跑 %s：sandbox.toml 里的 port 还在', async (op) => {
    const busy = createServer()
    await new Promise<void>((resolve) => busy.listen(0, '127.0.0.1', resolve))
    const dataDir = katanaFolder()
    const folder = katanaFolder()
    writeFileSync(join(folder, 'scripts', 'katana.py'), 'console.log("[]")')
    const moves: (string | null)[] = []
    const children: FakeChild[] = []
    const engines = createEngineConnections({
      dataDir,
      bridge: {
        baseUrl: `ws://127.0.0.1:${(busy.address() as AddressInfo).port}`,
        moveTo: (url) => moves.push(url),
        attached: () => false,
      },
      supervisor: (options) =>
        createEngineSupervisor({
          ...options,
          spawn: () => {
            const child = new FakeChild(1)
            children.push(child)
            return child
          },
          killTree: (child) => (child as FakeChild).exit(null, 'SIGTERM'),
        }),
    })
    await engines.admin.put('e1', { provider: 'engine', folder, python: process.execPath, matching: 'sandbox' })
    engines.channel.connect('e1')
    await until(() => children.length === 1)
    const port = new URL(moves[0]!).port
    await new Promise((done) =>
      op === 'backtest'
        ? engines.backtest({ strategy: 'dca', params: {} }, done)
        : engines.backtestRead(undefined, done),
    )
    expect(readFileSync(join(dataDir, 'engine', 'sandbox.toml'), 'utf8')).toContain(`port = ${port}\nbalance`)
    await engines.close()
    busy.close()
  })

  it.each([
    ['桥已经连着那台引擎', true],
    ['桥还没连上，但端口上握得上手', false],
  ])('端口上是正在跑的引擎（%s）：不起、不挪桥，说明怎么办', async (_name, watching) => {
    const running = await startFakeEngine()
    const bridge = createEngineBridge({ url: running.url })
    const moved = vi.spyOn(bridge, 'moveTo')
    if (!watching) vi.spyOn(bridge, 'attached').mockReturnValue(false)
    else await until(() => bridge.attached(), '桥没连上')
    const children: FakeChild[] = []
    const engines = createEngineConnections({
      dataDir: katanaFolder(),
      bridge,
      supervisor: (options) =>
        createEngineSupervisor({
          ...options,
          hasUv: () => true,
          spawn: () => {
            const child = new FakeChild(1)
            children.push(child)
            return child
          },
        }),
    })
    try {
      await engines.admin.put('e1', { provider: 'engine', folder: katanaFolder(), matching: 'sandbox' })
      engines.channel.connect('e1')
      await until(() => (engines.admin.get('e1') as { link: string }).link === 'failed', '没报失败', 8000)
      expect(engines.admin.get('e1')).toMatchObject({
        reason: expect.stringContaining('端口已被正在运行的引擎占用'),
      })
      expect(children).toHaveLength(0)
      expect(moved).not.toHaveBeenCalled()
      engines.channel.disconnect('e1')
    } finally {
      await engines.close()
      bridge.close()
      await running.close()
    }
  })
})
