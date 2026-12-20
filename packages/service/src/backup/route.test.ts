// SPDX-License-Identifier: AGPL-3.0-only
// /backup/secrets 的接口：只给 ui 角色、只认 POST、口令错与没口令的状态码、回答里没有密钥的值。
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { mainOnlyBackup, routeBackup } from './route.ts'
import { createSecretsBackup } from './service.ts'

const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve))
})

async function serve(role = 'ui') {
  const vault = createMemoryVault()
  vault.write('source-a', { token: 'tok-SECRET' })
  const admin = mainOnlyBackup(createSecretsBackup({ vault, scrypt: { N: 1024, r: 8, p: 1 } }))
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '', 'http://x').pathname
    void routeBackup(admin, request, response, path, role, MAIN_PRINCIPAL, {}).then((handled) => {
      if (!handled) {
        response.writeHead(404)
        response.end()
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { base, post }
}

describe('/backup/secrets', () => {
  it('导出、识别、应用一圈；回答里没有值', async () => {
    const { post } = await serve()
    const exported = await post('/backup/secrets/export', { passphrase: 'correct horse' })
    expect(exported.status).toBe(200)
    const body = (await exported.json()) as { file: string; count: number }
    expect(body.count).toBe(1)
    expect(body.file).not.toContain('SECRET')
    const inspected = await post('/backup/secrets/inspect', { file: body.file, passphrase: 'correct horse' })
    const text = await inspected.text()
    expect(JSON.parse(text)).toEqual({ items: [{ name: 'source-a', state: 'same' }] })
    expect(text).not.toContain('SECRET')
  })

  it('没口令、口令短、口令错各有状态码', async () => {
    const { post } = await serve()
    expect(await (await post('/backup/secrets/export', {})).json()).toEqual({ error: 'passphrase_required' })
    expect((await post('/backup/secrets/export', { passphrase: 'short' })).status).toBe(400)
    const { file } = (await (await post('/backup/secrets/export', { passphrase: 'correct horse' })).json()) as {
      file: string
    }
    const wrong = await post('/backup/secrets/apply', { file, passphrase: 'wrong horse', names: ['source-a'] })
    expect(wrong.status).toBe(400)
    expect(await wrong.json()).toEqual({ error: 'bad_passphrase' })
    expect((await post('/backup/secrets/undo', { batch: 'aaaaaaaaaaaa' })).status).toBe(404)
  })

  it('agent 角色 403；GET 405；别的路径 404', async () => {
    const agent = await serve('agent')
    expect((await agent.post('/backup/secrets/export', { passphrase: 'correct horse' })).status).toBe(403)
    const { base, post } = await serve()
    expect((await fetch(`${base}/backup/secrets/export`)).status).toBe(405)
    expect((await post('/backup/other', {})).status).toBe(404)
  })
})
