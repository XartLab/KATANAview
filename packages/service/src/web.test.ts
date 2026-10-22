// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { generateToken } from './access.ts'
import { createService } from './server.ts'
import { createSite } from './site.ts'
import { DEFAULT_WEB_PORT, defaultDataDir, parseWebArguments, portIsFree, requestLaunchUrl } from './web.ts'

describe('网页版入口的参数', () => {
  it('默认：固定端口、数据目录在用户目录下、打开浏览器', () => {
    const options = parseWebArguments([], { webRoot: '/app/web' })
    expect(options).toEqual({ port: DEFAULT_WEB_PORT, dataDir: defaultDataDir(), webRoot: '/app/web', open: true })
  })

  it('--port、--data-dir、--web-root、--no-open', () => {
    const options = parseWebArguments(['--port', '8123', '--data-dir', '/data', '--web-root', '/ui', '--no-open'], {
      webRoot: '/app/web',
    })
    expect(options).toEqual({ port: 8123, dataDir: '/data', webRoot: '/ui', open: false })
  })

  it('端口不对、不认识的参数：报错', () => {
    for (const port of ['0', '70000', 'abc', '1.5'])
      expect(() => parseWebArguments(['--port', port], { webRoot: '/w' }), port).toThrow()
    expect(() => parseWebArguments(['--what'], { webRoot: '/w' })).toThrow()
  })

  it('默认数据目录按系统放', () => {
    expect(defaultDataDir('win32', { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' })).toBe(
      join('C:\\Users\\a\\AppData\\Local', 'katana-console'),
    )
    expect(defaultDataDir('darwin', {})).toBe(join(homedir(), 'Library', 'Application Support', 'katana-console'))
    expect(defaultDataDir('linux', { XDG_DATA_HOME: '/x' })).toBe(join('/x', 'katana-console'))
    expect(defaultDataDir('linux', {})).toBe(join(homedir(), '.local', 'share', 'katana-console'))
  })
})

describe('端口', () => {
  it('被占着的端口：portIsFree 说不能用；空着的能用', async () => {
    const { createServer } = await import('node:net')
    const holder = createServer()
    const port = await new Promise<number>((resolve) =>
      holder.listen(0, '127.0.0.1', () => resolve((holder.address() as { port: number }).port)),
    )
    expect(await portIsFree(port)).toBe(false)
    await new Promise<void>((resolve) => holder.close(() => resolve()))
    expect(await portIsFree(port)).toBe(true)
  })
})

describe('再运行一次：向开着的实例要登录链接', () => {
  it('凭数据目录里运行文件的 token 要到新链接；token 不对、没有运行文件回 null', async () => {
    const token = generateToken()
    const probe = createService({ token, allowedOrigins: ['katana://app'], version: '0.0.0' })
    const port = await probe.listen()
    await probe.close()
    const origin = `http://127.0.0.1:${port}`
    const dataDir = mkdtempSync(join(tmpdir(), 'katana-web-'))
    const site = createSite({ root: dataDir, token })
    const service = createService({ token, allowedOrigins: [origin], version: '0.0.0', site })
    await service.listen(port)
    try {
      expect(await requestLaunchUrl(dataDir, port)).toBeNull()
      writeFileSync(join(dataDir, `web-${port}.json`), JSON.stringify({ port, token: 'wrong' }))
      expect(await requestLaunchUrl(dataDir, port)).toBeNull()
      writeFileSync(join(dataDir, `web-${port}.json`), JSON.stringify({ port, token }))
      expect(await requestLaunchUrl(dataDir, port)).toMatch(new RegExp(`^${origin}/\\?launch=`))
    } finally {
      await service.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
