// SPDX-License-Identifier: AGPL-3.0-only
// 备份撤回的服务端幂等记录（#3477）：客户端撤回每条服务侧记录时带 Idempotency-Key（backup-undo:<批次>:<条目>），
// 服务端按「范围 + 方法 + 路径 + 键」认同一笔恢复；响应在路上丢了再重试时直接回上次成功的结果，不重复执行。
// 只在真正成功（2xx、ok !== false、failed 为空）时记录；失败与部分失败不记，让重试继续执行。

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { parseJsonUnknown } from '../safe-json.ts'

export type UndoReply = { status: number; body: string }

const KEY_SHAPE = /^backup-undo:[A-Za-z0-9._:-]{1,128}$/
const MAX_ENTRIES = 2000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseUndoKey(header: string | string[] | undefined): string | null {
  const raw = Array.isArray(header) ? header[0] : header
  return typeof raw === 'string' && KEY_SHAPE.test(raw) ? raw : null
}

export function isUndoRoute(method: string | undefined, pathname: string): boolean {
  if (method === 'POST') {
    return pathname === '/backup/secrets/undo' || pathname === '/monitor/alerts' || pathname === '/monitor/rules'
  }
  if (method === 'DELETE') {
    return (
      pathname.startsWith('/monitor/rules/') || pathname.startsWith('/tasks/') || pathname.startsWith('/data-sources/')
    )
  }
  if (method === 'PUT') {
    return pathname.startsWith('/tasks/') || pathname.startsWith('/data-sources/')
  }
  return false
}

/** 只有整步真正成功才记为已完成：告警返回 {ok:false} 或密钥返回非空 failed 都留给重试。 */
function isCompleteUndoReply(status: number, body: string): boolean {
  if (status < 200 || status >= 300) return false
  if (body.trim() === '') return true
  try {
    const parsed = parseJsonUnknown(body)
    if (isRecord(parsed)) {
      if (parsed.ok === false) return false
      if (Array.isArray(parsed.failed) && parsed.failed.length > 0) return false
    }
    return true
  } catch {
    return false
  }
}

type UndoLog = {
  get(key: string): UndoReply | undefined
  set(key: string, reply: UndoReply, persist: boolean): void
}

export function createUndoLog(dataDir?: string): UndoLog {
  const filePath = dataDir ? join(dataDir, 'backup-undo-log.json') : undefined
  const memory = new Map<string, UndoReply>()
  const persisted = new Map<string, UndoReply>()

  if (filePath && existsSync(filePath)) {
    try {
      const parsed = parseJsonUnknown(readFileSync(filePath, 'utf8'))
      if (isRecord(parsed) && isRecord(parsed.entries)) {
        for (const [key, item] of Object.entries(parsed.entries)) {
          if (isRecord(item) && typeof item.status === 'number' && typeof item.body === 'string') {
            const entry = { status: item.status, body: item.body }
            memory.set(key, entry)
            persisted.set(key, entry)
          }
        }
      }
    } catch {
      // 日志损坏时从空开始
    }
  }

  const trim = (map: Map<string, UndoReply>) => {
    while (map.size > MAX_ENTRIES) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
  }

  const flush = () => {
    if (!filePath) return
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      const tmp = `${filePath}.tmp`
      writeFileSync(tmp, JSON.stringify({ version: 1, entries: Object.fromEntries(persisted) }), 'utf8')
      renameSync(tmp, filePath)
    } catch {
      // 落盘失败不影响内存中的幂等保护
    }
  }

  return {
    get: (key) => memory.get(key),
    set(key, reply, persist) {
      memory.set(key, reply)
      trim(memory)
      if (persist) {
        persisted.set(key, reply)
        trim(persisted)
        flush()
      }
    },
  }
}

function toBuffer(chunk: unknown, encoding?: BufferEncoding): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk
  if (chunk instanceof Uint8Array) return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
  return Buffer.from(String(chunk), encoding ?? 'utf8')
}

/** 截获单次 HTTP 响应的状态与正文，在 end 时立即落账（即使连接随后断开也已记下）。 */
export function captureUndoReply(response: ServerResponse, onFinish: (reply: UndoReply | null) => void): void {
  const chunks: Buffer[] = []
  let status: number | null = null
  let settled = false
  const origWriteHead = response.writeHead.bind(response)
  const origWrite = response.write.bind(response)
  const origEnd = response.end.bind(response)

  response.writeHead = ((code: number, ...rest: unknown[]) => {
    status = code
    return (origWriteHead as (...args: unknown[]) => ServerResponse)(code, ...rest)
  }) as ServerResponse['writeHead']

  response.write = ((...args: unknown[]) => {
    const [chunk, encoding] = args
    if (chunk !== undefined && chunk !== null) {
      chunks.push(toBuffer(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : undefined))
    }
    return (origWrite as (...a: unknown[]) => boolean)(...args)
  }) as ServerResponse['write']

  response.end = ((...args: unknown[]) => {
    const [chunk, encoding] = args
    if (typeof chunk !== 'function' && chunk !== undefined && chunk !== null) {
      chunks.push(toBuffer(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : undefined))
    }
    if (!settled) {
      settled = true
      const finalStatus = status ?? response.statusCode
      const body = Buffer.concat(chunks).toString('utf8')
      onFinish(isCompleteUndoReply(finalStatus, body) ? { status: finalStatus, body } : null)
    }
    return (origEnd as (...a: unknown[]) => ServerResponse)(...args)
  }) as ServerResponse['end']
}
