// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { readHandoff, type Handoff } from '../handoff.ts'
import { main } from '../packs/author-cli.ts'
import { goodHeaders, requestShutdown, send } from '../test-support.ts'

// #2272：扩展作者照文档做的部件，在 pnpm dev:all 的服务（开发入口，dev/run.ts）里要列得出来、页面要出得来。
// 整条路真走一遍，不经测试车道：起开发入口服务（有数据目录）→ 不带 --data-dir 跑 katana-pack dev（目录从服务的交接文件来）→
// 重启服务（装上之后要重启一次，#2272 的 5）→ GET /widgets 与部件页。
// 修前（run.ts 的部件服务只绑测试车道的登记表）：/packs 里包是 active，/widgets 却是 []，这条红。
const STANDALONE = resolve(import.meta.dirname, '../standalone.ts')
const ORIGIN = 'http://127.0.0.1:5999'
const CODE = 'document.getElementById("root").textContent = "hello"'

let root = ''
let children: ChildProcess[] = []
const env = (over: Record<string, string>) => ({
  ...process.env,
  KATANA_SERVICE_ORIGINS: ORIGIN,
  KATANA_BINANCE: 'off',
  KATANA_OKX: '',
  KATANA_ASHARE: 'off',
  KATANA_ALPACA: 'off',
  KATANA_MACRO: 'off',
  ...over,
})

async function startService(overrides: Record<string, string>, handoff: string, previous?: Handoff, cwd?: string) {
  const child = spawn('node', ['--no-warnings', '--experimental-strip-types', STANDALONE], {
    env: env(overrides),
    ...(cwd ? { cwd } : {}),
    stdio: 'ignore',
  })
  children.push(child)
  // 交接文件是服务监听成功后写的：等到它是这个进程写的（pid 对得上，不是上一个服务留下的）。
  for (let i = 0; i < 300; i++) {
    const found = await readHandoff(handoff).catch(() => null)
    if (found && found.pid === child.pid && found.token !== previous?.token) return { child, handoff: found }
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error('服务没起来')
}
const stop = (child: ChildProcess) =>
  new Promise<void>((done) => {
    if (child.exitCode !== null) return done()
    child.once('exit', () => done())
    requestShutdown(child)
  })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-main-scope-widgets-'))
  children = []
})
afterEach(async () => {
  for (const child of children) if (child.exitCode === null) child.kill('SIGKILL')
  await rm(root, { recursive: true, force: true })
})

describe('开发入口：装进主数据目录的部件', () => {
  it('katana-pack dev 不带 --data-dir 装进服务正在用的目录，重启后 /widgets 与部件页都有', async () => {
    const data = join(root, 'dev-data')
    const handoffFile = join(root, 'run', 'service.json')
    const pack = join(root, 'my-pack')
    await mkdir(join(pack, 'dist'), { recursive: true })
    await writeFile(join(pack, 'dist', 'w.js'), CODE)
    await writeFile(
      join(pack, 'package.json'),
      JSON.stringify({
        name: 'katana-pack-my-pack',
        version: '0.1.0',
        files: ['dist', 'package.json'],
        katana: {
          id: 'my-pack',
          version: '0.1.0',
          api: '1',
          markets: [],
          permissions: { network: [], runner: [] },
          contributes: { widgets: [{ id: 'index-table', name: 'Index table', entry: 'dist/w.js' }] },
        },
      }),
    )
    const settings = { KATANA_DATA_DIR: data, KATANA_SERVICE_HANDOFF: handoffFile }

    // 1. 服务先起着（pnpm dev:all 的样子）；交接文件里有它的数据目录。
    const first = await startService(settings, handoffFile)
    expect(first.handoff.dataDir).toBe(data)

    // 2. 作者在另一个终端跑 katana-pack dev：没有 --data-dir、也没有 KATANA_DATA_DIR，只有同一个交接文件的位置。
    const saved = { handoff: process.env.KATANA_SERVICE_HANDOFF, data: process.env.KATANA_DATA_DIR }
    process.env.KATANA_SERVICE_HANDOFF = handoffFile
    delete process.env.KATANA_DATA_DIR
    const lines: string[] = []
    let code: number
    try {
      code = await main(['dev', pack, '--once', '--yes'], (line) => lines.push(line))
    } finally {
      for (const [key, value] of [
        ['KATANA_SERVICE_HANDOFF', saved.handoff],
        ['KATANA_DATA_DIR', saved.data],
      ] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
    expect(code, lines.join('\n')).toBe(0)
    expect(lines.join('\n')).toContain(`数据目录 ${data}（运行中的本机服务`)
    expect(await readFile(join(data, 'packs', 'profiles', 'default.yaml'), 'utf8')).toContain('my-pack')

    // 3. 重启服务读到它。
    await stop(first.child)
    const second = await startService(settings, handoffFile, first.handoff)
    const port = new URL(second.handoff.url).port
    const headers = goodHeaders(Number(port), ORIGIN, second.handoff.token)
    const packs = JSON.parse((await send({ port: Number(port), path: '/packs', headers })).body) as {
      items: { widgets?: { pack: string; id: string }[] }
    }
    expect(packs.items.widgets?.map((item) => `${item.pack}/${item.id}`)).toEqual(['my-pack/index-table'])
    const reply = await send({ port: Number(port), path: '/widgets', headers })
    expect(reply.status).toBe(200)
    const widgets = JSON.parse(reply.body) as { pack: string; id: string; hash: string }[]
    expect(widgets.map((item) => `${item.pack}/${item.id}`)).toEqual(['my-pack/index-table'])

    // 4. 部件页也出得来（子域、带哈希），内容是包里那份脚本。
    const page = await send({
      port: Number(port),
      path: `/p/my-pack/index-table/${widgets[0]!.hash}`,
      headers: { host: `w-0123456789abcdef.localhost:${port}` },
    })
    expect(page.status).toBe(200)
    expect(page.body).toContain(CODE)
  }, 180_000)

  it('KATANA_DATA_DIR 是相对路径：交接文件里写的是服务自己解析后的绝对路径，换个目录跑作者工具也不会装错', async () => {
    const handoffFile = join(root, 'run', 'service.json')
    await mkdir(join(root, 'cwd'))
    const started = await startService(
      { KATANA_DATA_DIR: 'reldata', KATANA_SERVICE_HANDOFF: handoffFile },
      handoffFile,
      undefined,
      join(root, 'cwd'),
    )
    expect(started.handoff.dataDir).toBe(join(root, 'cwd', 'reldata'))
  })
})
