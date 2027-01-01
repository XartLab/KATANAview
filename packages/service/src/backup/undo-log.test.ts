// SPDX-License-Identifier: AGPL-3.0-only
// 备份撤回的服务端幂等（#3477）：同键重试直接回上次成功结果、失败/部分失败不缓存、重启后仍识别已完成键。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import type { DataSourceAdmin } from '../exchanges/custom/admin.ts'
import { mainOnlyBackup } from './route.ts'
import type { SecretsBackup } from './service.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const running: Service[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'katana-undo-log-'))
  dirs.push(dir)
  return dir
}

function stubBackup(onUndo: (batch: string) => { restored: number; failed: string[] }): SecretsBackup {
  const fail = () => {
    throw new Error('unused')
  }
  return {
    export: fail,
    inspect: fail,
    apply: fail,
    undo: (batch) => onUndo(batch),
  }
}

describe('备份撤回的服务端幂等（#3477）', () => {
  it('预检允许 Idempotency-Key；同键重复删除数据源只执行一次，服务重启后仍然幂等', async () => {
    const dataDir = tempDir()
    let calls = 0
    const dataSources: DataSourceAdmin = async (request, pathname) => {
      if (request.method === 'DELETE' && pathname === '/data-sources/my-src') {
        calls++
        return { status: 200, body: { ok: true } }
      }
      return null
    }
    const start = async () => {
      const service = createService({
        token: TOKEN,
        allowedOrigins: [ORIGIN],
        version: '1.0.0',
        dataDir,
        dataSources,
      })
      running.push(service)
      return { service, port: await service.listen() }
    }

    const first = await start()
    const preflight = await send({
      port: first.port,
      method: 'OPTIONS',
      path: '/data-sources/my-src',
      headers: { host: `127.0.0.1:${first.port}`, origin: ORIGIN, 'access-control-request-method': 'DELETE' },
    })
    expect(preflight.status).toBe(204)
    expect(String(preflight.headers['access-control-allow-headers'])).toContain('Idempotency-Key')

    const key = 'backup-undo:imp-1:0'
    const headers = { ...goodHeaders(first.port, ORIGIN, TOKEN), 'idempotency-key': key }
    const r1 = await send({ port: first.port, method: 'DELETE', path: '/data-sources/my-src', headers })
    expect(r1.status).toBe(200)
    expect(JSON.parse(r1.body)).toEqual({ ok: true })
    expect(calls).toBe(1)

    const r2 = await send({ port: first.port, method: 'DELETE', path: '/data-sources/my-src', headers })
    expect(r2.status).toBe(200)
    expect(JSON.parse(r2.body)).toEqual({ ok: true })
    expect(calls).toBe(1)

    await first.service.close()
    const second = await start()
    const r3 = await send({
      port: second.port,
      method: 'DELETE',
      path: '/data-sources/my-src',
      headers: { ...goodHeaders(second.port, ORIGIN, TOKEN), 'idempotency-key': key },
    })
    expect(r3.status).toBe(200)
    expect(JSON.parse(r3.body)).toEqual({ ok: true })
    expect(calls).toBe(1)
  })

  it('部分失败（failed 非空）不记完成，重试会再次执行直到全部成功后再幂等返回', async () => {
    let calls = 0
    const service = createService({
      token: TOKEN,
      allowedOrigins: [ORIGIN],
      version: '1.0.0',
      backup: mainOnlyBackup(
        stubBackup(() => {
          calls++
          return calls === 1 ? { restored: 1, failed: ['source-b'] } : { restored: 1, failed: [] }
        }),
      ),
    })
    running.push(service)
    const port = await service.listen()
    const headers = {
      ...goodHeaders(port, ORIGIN, TOKEN),
      'content-type': 'application/json',
      'idempotency-key': 'backup-undo:imp-2:0',
    }
    const body = JSON.stringify({ batch: '000000000001' })

    const partial = await send({ port, method: 'POST', path: '/backup/secrets/undo', headers, body })
    expect(partial.status).toBe(200)
    expect(JSON.parse(partial.body)).toEqual({ restored: 1, failed: ['source-b'] })
    expect(calls).toBe(1)

    const complete = await send({ port, method: 'POST', path: '/backup/secrets/undo', headers, body })
    expect(complete.status).toBe(200)
    expect(JSON.parse(complete.body)).toEqual({ restored: 1, failed: [] })
    expect(calls).toBe(2)

    const replay = await send({ port, method: 'POST', path: '/backup/secrets/undo', headers, body })
    expect(replay.status).toBe(200)
    expect(JSON.parse(replay.body)).toEqual({ restored: 1, failed: [] })
    expect(calls).toBe(2)
  })
})
