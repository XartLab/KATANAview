// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import type { Handoff } from '../handoff.ts'
import { resolveAuthorDataDir, type ResolveOptions } from './author-data-dir.ts'

const CWD = '/work'
const SERVICE: Handoff = { url: 'http://127.0.0.1:5000', token: 't', pid: 4242, dataDir: '/tmp/katana-dev-data' }
const base = (over: Partial<ResolveOptions> = {}): ResolveOptions => ({
  cwd: CWD,
  env: { XDG_DATA_HOME: '/home/u/.local/share' },
  platform: 'linux',
  read: async () => null,
  alive: () => true,
  ...over,
})

describe('katana-pack dev 的数据目录（#2272）', () => {
  it('--data-dir 最优先，相对路径按调用目录解析', async () => {
    const got = await resolveAuthorDataDir(
      base({ flag: 'mine', env: { KATANA_DATA_DIR: '/env' }, read: async () => SERVICE }),
    )
    expect(got).toMatchObject({ dir: resolve(CWD, 'mine'), source: 'flag' })
  })

  it('没给选项：读环境变量 KATANA_DATA_DIR；跟运行中的服务不一致时写明', async () => {
    const same = await resolveAuthorDataDir(
      base({ env: { KATANA_DATA_DIR: '/tmp/katana-dev-data' }, read: async () => SERVICE }),
    )
    expect(same).toMatchObject({ dir: '/tmp/katana-dev-data', source: 'env' })
    expect(same.notes).toHaveLength(1)
    const differ = await resolveAuthorDataDir(
      base({ env: { KATANA_DATA_DIR: '/elsewhere' }, read: async () => SERVICE }),
    )
    expect(differ.dir).toBe('/elsewhere')
    expect(differ.notes.join('\n')).toContain('/tmp/katana-dev-data')
    expect(differ.notes.join('\n')).toContain('4242')
  })

  it('都没给：用运行中的本机服务交接文件里的数据目录（pnpm dev:all）', async () => {
    const got = await resolveAuthorDataDir(base({ read: async () => SERVICE }))
    expect(got).toMatchObject({ dir: '/tmp/katana-dev-data', source: 'service' })
    expect(got.notes.join('\n')).toContain('pid 4242')
  })

  it('找不到运行中的服务：用默认目录，并明说它跟 dev:all 不是一个目录，不静默', async () => {
    const got = await resolveAuthorDataDir(base())
    expect(got).toMatchObject({ dir: '/home/u/.local/share/katana-console', source: 'default' })
    const text = got.notes.join('\n')
    expect(text).toContain('没找到运行中的本机服务')
    expect(text).toContain('--data-dir')
    expect(text).toContain('KATANA_DATA_DIR')
  })

  it('交接文件是陈旧的（进程已不在）：当作没有服务', async () => {
    const got = await resolveAuthorDataDir(base({ read: async () => SERVICE, alive: () => false }))
    expect(got.source).toBe('default')
  })

  it('pid 在、但交接文件里的端口连不上（pid 被别的进程复用）：当作没有服务；端口连得上才认', async () => {
    // 不注入 alive：走真实的判断。process.pid 一定在，端口开不开由测试决定。
    const live = { ...SERVICE, pid: process.pid }
    const server = createServer()
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const port = (server.address() as { port: number }).port
    try {
      const up = await resolveAuthorDataDir({
        ...base({ read: async () => ({ ...live, url: `http://127.0.0.1:${port}` }) }),
        alive: undefined,
      })
      expect(up.source).toBe('service')
    } finally {
      await new Promise((done) => server.close(done))
    }
    const down = await resolveAuthorDataDir({
      ...base({ read: async () => ({ ...live, url: `http://127.0.0.1:${port}` }) }),
      alive: undefined,
    })
    expect(down.source).toBe('default')
  })

  it('服务在跑但没有数据目录：用默认目录并说明这个服务装不了包', async () => {
    const { dataDir: _unused, ...bare } = SERVICE
    const got = await resolveAuthorDataDir(base({ read: async () => bare }))
    expect(got.source).toBe('default')
    expect(got.notes.join('\n')).toContain('没有数据目录')
  })

  it('交接文件里的数据目录不是绝对路径：不信它（按作者的目录解析会装错地方），当作没有并说明', async () => {
    const got = await resolveAuthorDataDir(base({ read: async () => ({ ...SERVICE, dataDir: 'reldata' }) }))
    expect(got.source).toBe('default')
    expect(got.notes.join('\n')).toContain('不是绝对路径')
  })

  it('交接文件读不了（权限不对）：不拦装包，把原因带进提示', async () => {
    const got = await resolveAuthorDataDir(
      base({
        read: async () => {
          throw new Error('权限太宽')
        },
      }),
    )
    expect(got.source).toBe('default')
    expect(got.notes.join('\n')).toContain('权限太宽')
  })
})
