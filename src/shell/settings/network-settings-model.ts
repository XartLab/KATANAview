// SPDX-License-Identifier: AGPL-3.0-only
import type {
  CustomProxy,
  ProxyChange,
  ProxyKind,
  ProxyMode,
  ProxyState,
} from '../../connections/service/network-proxy'

// 「设置 › 网络」页的表单模型（#1609）：草稿怎么从服务的现状来、什么时候能保存、怎么变成一次修改。纯函数，不碰 React。

export type ProxyDraft = {
  mode: ProxyMode
  kind: ProxyKind
  host: string
  /** 端口是文字：打到一半的、空的都要能显示，合不合法由 portOf 判。 */
  port: string
  username: string
  password: string
  /** 用户名或密码被改过（碰过）：没碰过保存时不带 auth，服务保留原来存的。 */
  authTouched: boolean
}

export function draftOf(state: ProxyState): ProxyDraft {
  return {
    mode: state.mode,
    kind: state.custom?.type ?? 'http',
    host: state.custom?.host ?? '',
    port: state.custom ? String(state.custom.port) : '',
    username: '',
    password: '',
    authTouched: false,
  }
}

/** 1–65535 的整数；别的（空、带小数点、带字母、超范围）是 null。 */
export function portOf(text: string): number | null {
  if (!/^\d{1,5}$/.test(text.trim())) return null
  const port = Number(text)
  return port >= 1 && port <= 65_535 ? port : null
}

/** 自定义要填的三样都合格才算数；host 不做格式判断（服务判，不合格回 400 的一句话），这里只要非空。 */
export function customOf(draft: ProxyDraft): CustomProxy | null {
  const port = portOf(draft.port)
  const host = draft.host.trim()
  return host !== '' && port !== null ? { type: draft.kind, host, port } : null
}

/** 草稿变成一次修改；自定义没填全是 null。凭据：没碰过不带，碰过且两样都空是清掉，否则换成填的。 */
export function changeOf(draft: ProxyDraft): ProxyChange | null {
  const custom = customOf(draft)
  if (draft.mode === 'custom' && !custom) return null
  return {
    mode: draft.mode,
    ...(custom ? { custom } : {}),
    ...(draft.authTouched
      ? {
          auth:
            draft.username === '' && draft.password === ''
              ? null
              : { username: draft.username, password: draft.password },
        }
      : {}),
  }
}

/** 和服务那边现在存的比，有没有要保存的改动。 */
export function isDirty(draft: ProxyDraft, state: ProxyState): boolean {
  if (draft.mode !== state.mode) return true
  if (draft.authTouched) return true
  if (draft.mode !== 'custom') return false
  const custom = customOf(draft)
  return (
    !custom ||
    custom.type !== state.custom?.type ||
    custom.host !== state.custom.host ||
    custom.port !== state.custom.port
  )
}

/** 代理地址的协议名给人看：socks5h → SOCKS5，https → HTTPS。 */
export function schemeLabel(scheme: string): string {
  if (scheme.startsWith('socks5')) return 'SOCKS5'
  if (scheme.startsWith('socks')) return 'SOCKS4'
  return scheme.toUpperCase()
}
