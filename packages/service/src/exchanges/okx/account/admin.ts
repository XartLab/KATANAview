// SPDX-License-Identifier: AGPL-3.0-only
import type { CredentialAdmin } from '../../../credential-admin.ts'
import { parseCredentials } from './credentials.ts'
import { ConfigureError, type OkxAccountManager } from './manager.ts'

// OKX 密钥的配置接口接到管理器上（HTTP 的部分在 credential-admin.ts）。回答里只有现状和一句原因，没有请求体里的任何内容。

export function createOkxCredentialAdmin(manager: OkxAccountManager): CredentialAdmin {
  return {
    name: 'okx',
    status: () => manager.status(),
    async configure(body) {
      const parsed = parseCredentials(body)
      if (!parsed.ok) return { status: 400, body: { error: 'invalid', message: parsed.error } }
      try {
        return { status: 200, body: await manager.configure(parsed.credentials) }
      } catch (error) {
        if (error instanceof ConfigureError)
          return {
            status: error.code === 'rejected' ? 422 : 409,
            body: { error: error.code, message: error.message },
          }
        throw error
      }
    },
    async clear() {
      return { status: 200, body: await manager.clear() }
    },
  }
}
