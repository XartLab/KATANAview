// SPDX-License-Identifier: AGPL-3.0-only
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from './access.ts'
import { createDetection, pickWhich, type DetectProbes, type Detected } from './connection-detect.ts'
import { createConnectionList, routeConnectionList } from './connection-list.ts'
import { engineCandidates, engineDetector } from './engines/detect.ts'
import { qmtDetector } from './exchanges/qmt/detect.ts'
import type { RunQmtcli } from './exchanges/qmt/qmtcli.ts'

// 连接的探测（决策记录 0062 第 2 条）：假的 PATH、文件系统与 qmtcli，探到什么、不探到什么、缓存与「已配的不再报」。

const ROOT = join('/', 'work')
const CHECKOUT = join(ROOT, 'KATANAview')

function probes(
  patch: Partial<DetectProbes> & { files?: string[]; dirs?: Record<string, string[]> } = {},
): DetectProbes {
  const files = new Set(patch.files ?? [join(CHECKOUT, 'pnpm-workspace.yaml')])
  return {
    platform: 'linux',
    which: async () => null,
    isFile: (path) => files.has(path),
    isDir: () => true,
    subdirs: (path) => patch.dirs?.[path] ?? [],
    cwd: CHECKOUT,
    home: join('/', 'home', 'me'),
    portOpen: async () => false,
    ...patch,
  }
}

describe('pickWhich', () => {
  it('Windows 上取 .exe（.cmd 不经 shell 起不来），别处取第一行', () => {
    const out = 'C:\\py\\Scripts\\qmtcli.cmd\r\nC:\\py\\Scripts\\qmtcli.exe\r\n'
    expect(pickWhich(out, 'win32')).toBe('C:\\py\\Scripts\\qmtcli.exe')
    expect(pickWhich('C:\\x\\qmtcli.cmd\r\n', 'win32')).toBeNull()
    expect(pickWhich('/usr/local/bin/qmtcli\n', 'linux')).toBe('/usr/local/bin/qmtcli')
    expect(pickWhich('', 'linux')).toBeNull()
  })
})

describe('QMT 探测器', () => {
  const at = '/usr/local/bin/qmtcli'
  const asset: RunQmtcli = async (argv) => {
    expect(argv).toEqual([at, 'account', 'asset'])
    return '{"ok": true, "data": {"account_id": "880001", "cash": 1}}\n'
  }

  it('PATH 上有 qmtcli 且 account asset 回资金账号：探到，交出绝对路径', async () => {
    const found = await qmtDetector(probes({ which: async () => at }), asset).detect()
    expect(found).toEqual({ provider: 'qmt', summary: '880001', fields: { command: at } })
  })

  it('PATH 上没有：不跑 qmtcli', async () => {
    let ran = false
    const found = await qmtDetector(probes(), async () => ((ran = true), '')).detect()
    expect(found).toBeNull()
    expect(ran).toBe(false)
  })

  it('qmtcli 回 ok:false、没有资金账号、或起不来：都不算探到', async () => {
    const which = async () => at
    for (const run of [
      async () => '{"ok": false, "error": "bridge not running"}\n',
      async () => '{"ok": true, "data": {"cash": 1}}\n',
      async () => {
        throw new Error('ENOENT')
      },
    ] satisfies RunQmtcli[])
      expect(await qmtDetector(probes({ which }), run).detect()).toBeNull()
  })
})

describe('引擎探测器', () => {
  const sibling = join(ROOT, 'k-atana')
  const script = (dir: string) => join(dir, 'scripts', 'katana.py')

  it('候选：工作目录与上级、仓库旁边的文件夹、家目录下的 k-atana / katana，按这个顺序', () => {
    const list = engineCandidates(probes({ dirs: { [ROOT]: ['KATANAview', 'k-atana'] } }))
    expect(list).toEqual([
      CHECKOUT,
      ROOT,
      join('/'),
      sibling,
      join('/', 'home', 'me', 'k-atana'),
      join('/', 'home', 'me', 'katana'),
    ])
  })

  it('仓库旁边有 k-atana：探到这个文件夹', async () => {
    const found = await engineDetector(
      probes({ files: [join(CHECKOUT, 'pnpm-workspace.yaml'), script(sibling)], dirs: { [ROOT]: ['k-atana'] } }),
    ).detect()
    expect(found).toEqual({ provider: 'engine', summary: sibling, fields: { folder: sibling } })
  })

  it('家目录下的 katana 也认', async () => {
    const home = join('/', 'home', 'me', 'katana')
    const found = await engineDetector(probes({ files: [script(home)] })).detect()
    expect(found?.fields).toEqual({ folder: home })
  })

  it('哪里都没有 scripts/katana.py：没探到', async () => {
    expect(await engineDetector(probes({ dirs: { [ROOT]: ['other'] } })).detect()).toBeNull()
  })

  it('引擎桥的端口已经有人在听：引擎已在跑，不建议再托管一个', async () => {
    const asked: string[] = []
    const found = await engineDetector(
      probes({
        files: [script(CHECKOUT)],
        portOpen: async (host, port) => (asked.push(`${host}:${port}`), true),
      }),
      'ws://127.0.0.1:47710',
    ).detect()
    expect(found).toBeNull()
    expect(asked).toEqual(['127.0.0.1:47710'])
  })
})

describe('createDetection', () => {
  const item: Detected = { provider: 'qmt', summary: '880001', fields: { command: 'qmtcli' } }

  it('30 秒内再问用上一次的结果；同时来问只跑一次；坏的探测器不连累别的', async () => {
    let clock = 0
    let runs = 0
    const detection = createDetection(
      [
        { provider: 'qmt', detect: async () => (runs++, item) },
        {
          provider: 'engine',
          detect: async () => {
            throw new Error('boom')
          },
        },
      ],
      { now: () => clock },
    )
    const [first, second] = await Promise.all([detection.list(), detection.list()])
    expect(first).toEqual([item])
    expect(second).toBe(first)
    expect(runs).toBe(1)
    clock = 29_999
    await detection.list()
    expect(runs).toBe(1)
    clock = 30_000
    await detection.list()
    expect(runs).toBe(2)
  })
})

describe('GET /connection-list/detected', () => {
  const found: Detected[] = [
    { provider: 'qmt', summary: '880001', fields: { command: 'qmtcli' } },
    { provider: 'engine', summary: '/k', fields: { folder: '/k' } },
  ]
  const get = { method: 'GET' } as IncomingMessage

  it('只报还没配的提供方；车道回空；只报不连', async () => {
    let connects = 0
    const admin = createConnectionList({
      detect: async () => found,
      channel: {
        providers: ['qmt', 'engine'],
        connections: () => [],
        connect: () => (connects++, null),
        disconnect: () => null,
      },
    })
    const detected = async (principal: string) =>
      ((await admin.detected(principal)).body as { detected: Detected[] }).detected
    expect(await detected(MAIN_PRINCIPAL)).toEqual(found)
    admin.put(MAIN_PRINCIPAL, 'q1', { name: 'QMT', provider: 'qmt', env: 'live', autoConnect: false, fields: {} })
    expect((await detected(MAIN_PRINCIPAL)).map((item) => item.provider)).toEqual(['engine'])
    expect(await detected('lane-1')).toEqual([])
    expect(connects).toBe(0)
  })

  it('经路由：GET 给 ui 角色；别的角色 403', async () => {
    const admin = createConnectionList({ detect: async () => found })
    const reply = await routeConnectionList(admin, get, '/connection-list/detected', 'ui', MAIN_PRINCIPAL)
    expect(reply!.status).toBe(200)
    expect((reply!.body as { detected: Detected[] }).detected).toHaveLength(2)
    const denied = await routeConnectionList(admin, get, '/connection-list/detected', 'agent', MAIN_PRINCIPAL)
    expect(denied?.status).toBe(403)
  })
})
