// SPDX-License-Identifier: AGPL-3.0-only
import type { ConfigProblem, CustomSourceConfig, ParsedConfig } from './config.ts'
import type { CustomSources } from './sources.ts'

// 导入配置前的预览（#2377，TSP 的「单表配置分享」X17：导入前先预览、同名可换标识、不覆盖已有的配置与 token）：
// 这份配置会登记哪些数据集与记录型 schema、标识（id）会不会撞上已有的或内置的；撞上了可以换一个标识再预览。
// 只校验、不存：存仍然走 POST /data-sources（那里有准入）。配置文件里本来就没有 token（auth 只写怎么带），导入后要 token 的在界面里单独填，所以预览里只说「要 token」，不碰 token。

export type IdState = 'free' | 'exists' | 'reserved'

export type ImportPreview = {
  /** 预览所指的配置原文：换了标识的是改过 id 的那一份，界面用它代替原来的。 */
  text: string
  id: string
  name: string
  idState: IdState
  /** id 不是 free 时，第一个没被占的 `<id>-2`、`<id>-3`……；找不到是 null。 */
  suggestedId: string | null
  auth: CustomSourceConfig['auth']['type']
  datasets: string[]
  schemas: { schema: string; source: 'file' | 'http'; poll: number | null }[]
}

/** 顶层 `id:` 那一行换成新的标识（保留行尾注释）；没有这一行（流式写法）是 null。 */
export function renameConfigId(text: string, id: string): string | null {
  const pattern = /^id:[ \t]*[^#\n]*?([ \t]*#.*)?$/m
  return pattern.test(text)
    ? text.replace(pattern, (_line, comment: string | undefined) => `id: ${id}${comment ?? ''}`)
    : null
}

/** 配置 id 的最长位数（config.ts 的 id 规则：2–32 位）。建议的标识也得守它，长 id 先截短再加后缀（#3015 在 32 位的 id 上撞到过 34 位的建议）。 */
const MAX_ID = 32

/** `<id>-<n>`，超长时把 id 截短（截掉末尾的短横线）再加后缀。 */
const withSuffix = (id: string, n: number) => {
  const suffix = `-${n}`
  return `${id.slice(0, MAX_ID - suffix.length).replace(/-+$/, '')}${suffix}`
}

/** `<id>-2` 起往后试，到这个数为止；用户要的是「换个不撞的名」，找不到就让他自己起一个。试多少个没有实测依据，起步值，待定（#2388）。 */
const SUGGEST_LIMIT = 20

export type PreviewReply =
  | { ok: true; preview: ImportPreview }
  | { ok: false; error: 'invalid_config'; problems: readonly ConfigProblem[] }
  | { ok: false; error: 'cannot_rename' }

export function previewImport(
  custom: Pick<CustomSources, 'config' | 'validate'>,
  parse: (text: string) => ParsedConfig,
  text: string,
  renameTo?: string,
): PreviewReply {
  let source = text
  if (renameTo !== undefined) {
    const renamed = renameConfigId(text, renameTo)
    if (renamed === null) return { ok: false, error: 'cannot_rename' }
    source = renamed
  }
  const parsed = parse(source)
  if (!parsed.ok) return { ok: false, error: 'invalid_config', problems: parsed.problems }
  const { config } = parsed
  const stateOf = (candidate: string): IdState => {
    const probe = candidate === config.id ? source : renameConfigId(source, candidate)
    const checked = probe === null ? null : custom.validate(probe)
    if (checked && !checked.ok && checked.problems.some((problem) => problem.code === 'reserved_id')) return 'reserved'
    return custom.config(candidate) ? 'exists' : 'free'
  }
  const idState = stateOf(config.id)
  let suggestedId: string | null = null
  if (idState !== 'free')
    for (let n = 2; n < 2 + SUGGEST_LIMIT && suggestedId === null; n++) {
      const candidate = withSuffix(config.id, n)
      if (stateOf(candidate) === 'free') suggestedId = candidate
    }
  return {
    ok: true,
    preview: {
      text: source,
      id: config.id,
      name: config.name,
      idState,
      suggestedId,
      auth: config.auth.type,
      datasets: Object.keys(config.datasets),
      schemas: Object.entries(config.records).map(([schema, record]) => ({
        schema,
        source: record.file ? 'file' : 'http',
        poll: record.poll?.interval ?? null,
      })),
    },
  }
}
