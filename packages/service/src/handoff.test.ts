// SPDX-License-Identifier: AGPL-3.0-only
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { handoffPath, readHandoff, removeHandoff, writeHandoff } from './handoff.ts'

const posix = process.platform !== 'win32'
const HANDOFF = { url: 'http://127.0.0.1:5000', token: 'a'.repeat(43), pid: 123 }

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-handoff-test-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('开发模式的交接文件', () => {
  it('写了能读回；没有这个文件是 null', async () => {
    const path = join(root, 'run', 'service.json')
    expect(await readHandoff(path)).toBeNull()
    await writeHandoff(path, HANDOFF)
    expect(await readHandoff(path)).toEqual(HANDOFF)
  })

  it('交接文件带着服务的数据目录（katana-pack dev 靠它找到服务读的目录，#2272）；没有也合法', async () => {
    const path = join(root, 'run', 'service.json')
    await writeHandoff(path, { ...HANDOFF, dataDir: '/tmp/katana-dev-data' })
    expect(await readHandoff(path)).toEqual({ ...HANDOFF, dataDir: '/tmp/katana-dev-data' })
    await writeFile(path, JSON.stringify({ ...HANDOFF, dataDir: 1 }), { mode: 0o600 })
    await expect(readHandoff(path)).rejects.toThrow('不是交接文件')
  })

  it.runIf(posix)('目录 0700、文件 0600：只有当前用户读得了', async () => {
    const path = join(root, 'run', 'service.json')
    await writeHandoff(path, HANDOFF)
    expect((await stat(join(root, 'run'))).mode & 0o777).toBe(0o700)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
  })

  it.runIf(posix)('目录权限被人放宽了就拒绝写和读，不替人改权限', async () => {
    const directory = join(root, 'run')
    await mkdir(directory, { mode: 0o755 })
    await chmod(directory, 0o755)
    await expect(writeHandoff(join(directory, 'service.json'), HANDOFF)).rejects.toThrow('权限太宽')
    await expect(readHandoff(join(directory, 'service.json'))).rejects.toThrow('权限太宽')
    expect((await stat(directory)).mode & 0o777).toBe(0o755)
  })

  it.runIf(posix)('文件权限太宽、或者是符号链接：读的时候拒绝', async () => {
    const directory = join(root, 'run')
    await mkdir(directory, { mode: 0o700 })
    const path = join(directory, 'service.json')
    await writeFile(path, JSON.stringify(HANDOFF), { mode: 0o644 })
    await chmod(path, 0o644)
    await expect(readHandoff(path)).rejects.toThrow('权限太宽')
    await rm(path)
    await writeFile(join(root, 'elsewhere.json'), JSON.stringify(HANDOFF), { mode: 0o600 })
    await symlink(join(root, 'elsewhere.json'), path)
    await expect(readHandoff(path)).rejects.toThrow('符号链接')
  })

  it('内容不是交接文件：报错', async () => {
    const path = join(root, 'run', 'service.json')
    await writeHandoff(path, HANDOFF)
    await writeFile(path, '{"url": 1}', { mode: 0o600 })
    await expect(readHandoff(path)).rejects.toThrow('不是交接文件')
  })

  it('退出时只删自己写的那一份：后起的服务换了 token，旧服务退出不能把它的文件删了', async () => {
    const path = join(root, 'run', 'service.json')
    await writeHandoff(path, HANDOFF)
    await removeHandoff(path, 'someone-else')
    expect(await readFile(path, 'utf8')).toContain(HANDOFF.token)
    await removeHandoff(path, HANDOFF.token)
    expect(await readHandoff(path)).toBeNull()
  })

  it('路径：环境变量最优先，其次 XDG_RUNTIME_DIR，最后临时目录下按用户分', () => {
    expect(handoffPath({ KATANA_SERVICE_HANDOFF: '/x/y.json', XDG_RUNTIME_DIR: '/run/user/1' })).toBe('/x/y.json')
    expect(handoffPath({ XDG_RUNTIME_DIR: '/run/user/1' })).toBe(join('/run/user/1', 'katana-console', 'service.json'))
    expect(handoffPath({})).toContain('katana-console-')
  })
})
