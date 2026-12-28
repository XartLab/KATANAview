// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包清单（package.json 的 katana 字段）的外壳 schema 与错误文字（#2057，决策记录 0052）。
// `contributes` 每一类的内容不在这里：各类别登记自己的 schema（registry.ts）。
// 清单的写法照 DeepSeek Harness 的 `dsh` 字段（MIT，2026-11-15 读 docs/architecture.md）。
import { parse as parseDomain } from 'tldts'
import { z } from 'zod'
import { LIMITS } from './limits.ts'
import { PACK_API, type PackPermissions } from './types.ts'

export const PACK_ID = /^[a-z][a-z0-9-]{1,63}$/

/** ISO 10383 的市场标识码：四位大写字母数字（XSHG、XNAS）。 */
const mic = z.string().regex(/^[A-Z0-9]{4}$/, '市场标识码要写 ISO 10383 的四位大写（如 XSHG）')
/**
 * 通配的主体必须是「可注册域名」或它的子域：公共后缀（co.uk、github.io 这类）下是别人的域名，放行等于放行一大片。
 * 判断用 tldts（Public Suffix List，含私有后缀）。
 */
function wildcardBaseAllowed(base: string): boolean {
  return parseDomain(base, { allowPrivateDomains: true }).domain !== null
}

/** 域名：小写，可以是 *.example.com 通配；不带协议、端口、路径。 */
const domain = z
  .string()
  .refine(
    (value) => !value.startsWith('*.') || wildcardBaseAllowed(value.slice(2)),
    '通配域名的主体不能是公共后缀（如 *.co.uk、*.github.io），要写到可注册的域名（如 *.example.com）',
  )
  .regex(
    /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
    '要写成域名（如 api.example.com），不带协议、端口、路径',
  )
/** 运行器命令：可执行文件名，不带路径与参数。 */
const command = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]*$/, '要写成可执行文件名（如 python3），不带路径与参数')

const permissions = z
  .object({
    network: z.array(domain).max(LIMITS.permissionNetwork).default([]),
    runner: z.array(command).max(LIMITS.permissionRunner).default([]),
  })
  .strict()
  .default({ network: [], runner: [] })

export const manifestSchema = z
  .object({
    id: z.string().regex(PACK_ID, '要小写字母开头，字母、数字、短横线，2 到 64 个字符'),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, '要写成语义化版本（如 1.0.0）'),
    api: z.literal(PACK_API, { error: `扩展接口版本只认 "${PACK_API}"` }),
    markets: z.array(mic).max(LIMITS.markets).default([]),
    permissions,
    contributes: z.record(z.string(), z.unknown()),
  })
  .strict()

export type PackManifest = {
  id: string
  version: string
  api: string
  markets: string[]
  permissions: PackPermissions
  contributes: Record<string, unknown>
}

/** 一句话描述 zod 的一个问题：缺字段、不认识的字段、取值不对分别写清。 */
export function describeIssue(issue: z.core.$ZodIssue, root: string): string {
  const where = [root, ...issue.path.map(String)].filter((part) => part !== '').join('.')
  if (issue.code === 'unrecognized_keys') {
    const keys = issue.keys.join('、')
    if (keys.split('、').includes('trade'))
      return `${where}：不认识的字段 ${keys}。扩展不能申请下单、账户、密钥相关的权限（决策记录 0029）`
    return `${where}：不认识的字段 ${keys}`
  }
  if (/received undefined/.test(issue.message)) return `${where}：缺少必填字段`
  return `${where}：${issue.message}`
}

/** 域名是否被声明覆盖：精确相等，或声明是 *.example.com 而它是 example.com 的子域。 */
export function networkAllowed(declared: readonly string[], host: string): boolean {
  return declared.some((item) => item === host || (item.startsWith('*.') && host.endsWith(item.slice(1))))
}
