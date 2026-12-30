// SPDX-License-Identifier: AGPL-3.0-only
// /tdx-local 设置接口（HTTP）：填路径服务先校验（不存在 / 不像 vipdoc 回 422 带原因，什么也不存），存好落盘、重启读得回来，
// 现状里路径后来坏了是 error 带原因；删掉回没填；agent 角色碰不到。
import type { IncomingMessage } from 'node:http'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../../access.ts'
import { createService, type Service } from '../../server.ts'
import { goodHeaders, send } from '../../test-support.ts'
import { createTdxLocalAdmin } from './admin.ts'
import { createTdxLocal } from './index.ts'
import { createSettings } from './settings.ts'

const ORIGIN = 'katana://app'
const TOKEN = generateToken()

let service: Service | null = null
let folder = ''
afterEach(async () => {
  await service?.close()
  service = null
  await rm(folder, { recursive: true, force: true })
})

async function start(dataDir: string) {
  const settings = createSettings({ dataDir })
  await settings.load()
  const tdx = createTdxLocal({ stored: settings.path })
  await tdx.refresh()
  service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.0.0',
    dataSources: createTdxLocalAdmin(tdx, settings),
  })
  const port = await service.listen()
  const call = async (method: string, body?: unknown, path = '/tdx-local') => {
    const reply = await send({
      port,
      path,
      method,
      headers: {
        ...goodHeaders(port, ORIGIN, TOKEN),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: reply.status, body: JSON.parse(reply.body) as Record<string, unknown> }
  }
  return { call, tdx }
}

const make = async () => {
  folder = await mkdtemp(join(tmpdir(), 'tdx-admin-'))
  const vipdoc = join(folder, 'tdx', 'vipdoc')
  await mkdir(join(vipdoc, 'sh', 'lday'), { recursive: true })
  return { data: join(folder, 'data'), vipdoc, install: join(folder, 'tdx') }
}

describe('/tdx-local', () => {
  it('没填：not_configured；填一个不存在的路径 422 带原因，什么也不存', async () => {
    const { data, vipdoc } = await make()
    const { call } = await start(data)
    expect(await call('GET')).toEqual({ status: 200, body: { path: null, state: 'not_configured' } })
    const bad = await call('PUT', { path: join(vipdoc, 'nope') })
    expect(bad.status).toBe(422)
    expect(bad.body.error).toBe('not_found')
    expect(bad.body.message).toMatchObject({ id: 'service.tdxLocal.pathMissing' })
    const notVipdoc = await call('PUT', { path: folder })
    expect(notVipdoc.body.error).toBe('not_vipdoc')
    expect((await call('PUT', { path: 'relative/path' })).body.error).toBe('invalid')
    expect((await call('PUT', {})).status).toBe(400)
    expect((await call('GET')).body.state).toBe('not_configured')
  })

  it('填通达信安装目录：存的是里面的 vipdoc；落盘，重启后读得回来', async () => {
    const { data, vipdoc, install } = await make()
    const first = await start(data)
    const saved = await first.call('PUT', { path: install })
    expect(saved).toEqual({ status: 200, body: { path: vipdoc, state: 'ready', origin: 'user' } })
    expect(JSON.parse(await readFile(join(data, 'tdx-local.json'), 'utf8'))).toEqual({ path: vipdoc })
    await service?.close()
    const second = await start(data)
    expect((await second.call('GET')).body).toEqual({ path: vipdoc, state: 'ready', origin: 'user' })
    expect(second.tdx.status().state).toBe('ready')
  })

  it('路径后来坏了（文件夹被删）：现状是 error 带原因，不是 ready；删掉路径回 not_configured 并删文件', async () => {
    const { data, vipdoc } = await make()
    const { call } = await start(data)
    await call('PUT', { path: vipdoc })
    await rm(vipdoc, { recursive: true })
    const down = await call('GET')
    expect(down.body).toMatchObject({ path: vipdoc, state: 'error', reason: { id: 'service.tdxLocal.pathMissing' } })
    expect(await call('DELETE')).toEqual({ status: 200, body: { path: null, state: 'not_configured' } })
    await expect(readFile(join(data, 'tdx-local.json'), 'utf8')).rejects.toThrow()
    expect((await call('DELETE')).status).toBe(200)
  })

  it('不是 GET / PUT / DELETE 回 405；agent 角色 403；别的路径交给下一个', async () => {
    const { data } = await make()
    const { call, tdx } = await start(data)
    expect((await call('POST', {})).status).toBe(405)
    const route = createTdxLocalAdmin(tdx, createSettings({}))
    const request = { method: 'GET', headers: {} } as IncomingMessage
    expect(await route(request, '/tdx-local', 'agent')).toEqual({ status: 403, body: { error: 'forbidden' } })
    expect(await route(request, '/tdx-localx', 'ui')).toBeNull()
  })
})
