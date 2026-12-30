// SPDX-License-Identifier: AGPL-3.0-only
// 本地通达信的设置接口，HTTP，过的关同按配置接的数据源（custom/admin.ts）：只给 ui 角色，线上帧（WebSocket）里没有。
//   GET    /tdx-local   现状：{path, state, reason?, origin?, detected?, through?}；state 是 not_configured（没填也没找到）、ready（能用）、
//                       error（填了但现在不能用，reason 是原因）。ready 时 origin 是 user（你填的）或 auto（自己找到的），through 是日线到哪天。
//                       path 只放你填的：自己找到的放 detected，免得编辑框把它回填、一保存就成了「你填的」。
//   PUT    /tdx-local   填 / 改路径（请求体 {path}）。服务先校验（存在、能读、像 vipdoc，填的是通达信安装目录就往里走一层 vipdoc），
//                       没过什么也不存：422 {error: 类, message}，类见 vipdoc.ts 的 PathProblemCode；过了回现状（path 是解析后的 vipdoc 路径）
//   DELETE /tdx-local   删掉路径（没填过也 200）
// 路径只是一个只读的文件夹位置：服务只在里面读 sh|sz|bj 下 lday、minline、fzline 的行情文件，文件名由 6 位数字代码拼出来，用户填的字符串不进文件名。

import type { IncomingMessage } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import { BodyError, readJson, type AdminReply } from '../../credential-admin.ts'
import type { TdxLocal, TdxLocalStatus } from './index.ts'
import type { TdxLocalSettings } from './settings.ts'
import { PathProblem, resolveVipdoc } from './vipdoc.ts'

export const TDX_LOCAL_PATH = '/tdx-local'
/** 请求体里只有一个路径，4 KiB 绰绰有余（路径最长 4096 字节再加 JSON 的包装，vipdoc.ts 的 MAX_PATH 先拦）。 */
const MAX_BODY = 8192

export type TdxLocalAdmin = (request: IncomingMessage, pathname: string, role: Role) => Promise<AdminReply | null>

const body = (status: TdxLocalStatus) => {
  if (status.state !== 'ready')
    return {
      path: status.path,
      state: status.state,
      ...(status.state === 'error' ? { reason: status.reason } : {}),
    }
  const { origin, through, state } = status
  return {
    ...(origin === 'user' ? { path: status.path } : { path: null, detected: status.path }),
    state,
    origin,
    ...(through === null ? {} : { through }),
  }
}

export function createTdxLocalAdmin(tdx: TdxLocal, settings: TdxLocalSettings): TdxLocalAdmin {
  async function route(request: IncomingMessage): Promise<AdminReply> {
    switch (request.method) {
      case 'GET':
        return { status: 200, body: body(await tdx.refresh()) }
      case 'PUT': {
        const given = ((await readJson(request, MAX_BODY)) ?? {}) as { path?: unknown }
        if (typeof given.path !== 'string')
          return { status: 400, body: { error: 'invalid', message: 'path is required' } }
        try {
          await settings.save(await resolveVipdoc(given.path))
        } catch (error) {
          if (error instanceof PathProblem) return { status: 422, body: { error: error.code, message: error.text } }
          throw error
        }
        return { status: 200, body: body(await tdx.refresh()) }
      }
      case 'DELETE':
        await settings.clear()
        // 回到自动识别：清掉以后重找一次，不等定时器；找得慢就先回现状。
        void tdx.rescan()
        return { status: 200, body: body(await tdx.refresh()) }
      default:
        return { status: 405, body: { error: 'method_not_allowed' } }
    }
  }
  return async (request, pathname, role) => {
    if (pathname !== TDX_LOCAL_PATH) return null
    if (role !== 'ui') return { status: 403, body: { error: 'forbidden' } }
    try {
      return await route(request)
    } catch (error) {
      if (error instanceof BodyError) return error.reply
      throw error
    }
  }
}
