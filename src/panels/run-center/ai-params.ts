// SPDX-License-Identifier: AGPL-3.0-only
// 问模型的几项参数（k-atana#4178，tv_signal）。名称、单位、默认值照引擎给的参数表，其余校验也由引擎做；
// 这里只挡一件引擎来不及挡的事：密钥本身被贴进表单。启动预估会随输入发给本机服务和引擎，所以要在进草稿之前拒收。

import { t } from '@lingui/core/macro'
import { AI_KEY_ENV_NAME } from '@katanaview/market/wire/engine'

export const AI_PARAMS: ReadonlySet<string> = new Set(['model_url', 'model', 'model_key_env', 'model_every_secs'])

/** 变量名那一格下面常驻的说明。 */
export const aiKeyNameHelp = (): string =>
  t`只能留空，或填 AI_MODEL_KEY、AI_MODEL_KEY_后缀（大写字母、数字、下划线，后缀最多 32 个）`

/** 这个变量名能不能发给引擎；能是 null。message 里不带输入的值。 */
export function aiKeyNameError(name: string): string | null {
  return AI_KEY_ENV_NAME.test(name) ? null : t`这个名字不能用：只能留空，或 AI_MODEL_KEY、AI_MODEL_KEY_后缀`
}

// 能当变量名打进格子里的写法；能不能用另看 aiKeyNameError（打到一半的名字要留得住）
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
/** 常见服务商密钥的开头。 */
const KEY_PREFIX =
  /(^|[^A-Za-z0-9])sk-|^(sk|pk|rk)_(live|test|proj)|^gh[pousr]_|^github_pat_|^AIza|^AKIA|^eyJ|^xox[abp]-/

/**
 * 像密钥本身：常见前缀，或连着 20 个以上字母数字混排。20 这个长度待定（测量票 #3349）。
 * 只用来给不合规的输入挑提示、定清不清格：合规名字先按 AI_KEY_ENV_NAME 放行，后缀再长也不走这里。
 */
export function looksLikeSecret(value: string): boolean {
  const text = value.trim()
  return (
    KEY_PREFIX.test(text) ||
    text.split(/[^A-Za-z0-9]+/).some((part) => part.length >= 20 && /\d/.test(part) && /[A-Za-z]/.test(part))
  )
}

/**
 * 这次输入收不收。null 是收；否则不进草稿，message 写在字段下，clear 时连格里原有的内容一起清掉
 * （像密钥的内容可能是一个字一个字打进来的）。message 里不带输入的值。
 */
export function refusedAiInput(key: string, value: string): { message: string; clear: boolean } | null {
  if (key === 'model_key_env') {
    if (AI_KEY_ENV_NAME.test(value)) return null
    if (looksLikeSecret(value))
      return { message: t`这像是密钥本身，没有收下。这里只填环境变量名，如 AI_MODEL_KEY`, clear: true }
    return ENV_NAME.test(value) ? null : { message: aiKeyNameError(value) ?? '', clear: false }
  }
  if (key === 'model_url' && (/^[^/]*\/\/[^/]*@/.test(value) || value.includes('?')))
    return { message: t`接口地址里不能带账号密码或查询参数，没有收下`, clear: true }
  return null
}
