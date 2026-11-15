// SPDX-License-Identifier: AGPL-3.0-only
// 清单类别 contributes.runners（#2059，父规格 #2056 第 4 条）：扩展要跑代码时，在本机服务之外的进程里跑，经 stdio 上的 MCP 交出数据集的表。
// 一项 = 一个运行器的声明；每项的字段都是作者写的，服务不替作者定数：timeoutMs、maxTotalMs、concurrency 必填（没有默认值，也没有上限，上限等实测，#2063）。
// 网络域名（network）只做声明与登记（装的时候给人看，#2056 第 7 条）；服务目前不在进程层面拦网络，没有 OS 沙箱；进程级隔离见 #2068。

import { isAbsolute, relative, resolve } from 'node:path'
import { z } from 'zod'

/** 环境变量名里像密钥的：作者不许往运行器的环境里塞（照 DeepSeek Harness 的 SENSITIVE_ENV_PATTERN，subprocess/src/index.ts，MIT）。 */
const SECRET_SHAPED = /KEY|PASSWORD|SECRET|TOKEN|CREDENTIAL/i
/** 服务自己的变量（网关地址、令牌、数据目录……）都在这个前缀下，运行器不许要。 */
const SERVICE_PREFIX = /^KATANA_/i

const domain = z
  .string()
  .max(253)
  .regex(/^(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i, 'domain name expected')

export const runnerEntrySchema = z
  .object({
    /** 运行器编号：小写字母数字与连字符；在一个扩展包里唯一。 */
    id: z
      .string()
      .max(48)
      .regex(/^[a-z][a-z0-9-]*$/),
    /** 这个运行器供数的交易所（ISO MIC，如 XSHG）：登记成数据源时的 venues，至少一个。 */
    markets: z.array(z.string().min(1).max(64)).min(1).max(16),
    /** 命令：PATH 里的名字（python3、node），或相对扩展目录的路径。 */
    command: z.string().min(1).max(256),
    args: z.array(z.string().max(1024)).max(64).default([]),
    /** 工作目录：相对扩展目录，不许跳出去；不写就是扩展目录。 */
    cwd: z.string().min(1).max(256).optional(),
    /** 一次调用最多多久（毫秒）；运行器每发一次进度通知就重新计（长任务不断报进度就不会超时）。 */
    timeoutMs: z.number().int().positive(),
    /** 不管有没有进度，一次调用总共最多多久（毫秒）；到点就杀（进度通知只能续 timeoutMs，不能无限续命）。必填，不小于 timeoutMs。 */
    maxTotalMs: z.number().int().positive(),
    /** 同时最多几个调用（每个调用一个进程）；多的排队。 */
    concurrency: z.number().int().positive(),
    /**
     * 结果缓存：键是 (扩展, 实体, asOf, 参数)。默认**全部参数**都进键（作者漏列只会少命中，不会返回错结果）；ignore 是显式不进键的参数名，
     * entity 是哪个参数是「实体」（如品种代码）。ttlMs 是取「最新」（没给 asOf）的结果能用多久；给了 asOf 的结果不会变，不过期。不写 cacheKey 就不缓存。
     */
    cacheKey: z
      .object({
        entity: z.string().min(1).max(64).optional(),
        ignore: z.array(z.string().min(1).max(64)).max(32).default([]),
        ttlMs: z.number().int().positive(),
      })
      .strict()
      .optional(),
    /** 声明的网络域名：这个运行器要连的地方。 */
    network: z.array(domain).max(64).default([]),
    /** 额外给运行器的环境变量（不含密钥类、不含服务自己的变量）；运行器拿到的环境只有它加上一小份系统白名单。 */
    env: z
      .record(z.string().min(1).max(128), z.string().max(4096))
      .default({})
      .refine(
        (env) => Object.keys(env).every((name) => !SECRET_SHAPED.test(name) && !SERVICE_PREFIX.test(name)),
        'env must not carry secret-shaped or KATANA_ names',
      ),
  })
  .strict()
  .refine((entry) => entry.maxTotalMs >= entry.timeoutMs, {
    path: ['maxTotalMs'],
    message: 'maxTotalMs must not be less than timeoutMs',
  })
  .refine((entry) => entry.cacheKey?.entity === undefined || !entry.cacheKey.ignore.includes(entry.cacheKey.entity), {
    path: ['cacheKey'],
    message: 'entity must not be in ignore',
  })
export type RunnerEntry = z.infer<typeof runnerEntrySchema>

/** 工作目录落到扩展目录里的哪里；跳出扩展目录（绝对路径、..）是错的。 */
export function runnerCwd(packDir: string, entry: Pick<RunnerEntry, 'cwd'>): string {
  const cwd = resolve(packDir, entry.cwd ?? '.')
  const inside = relative(packDir, cwd)
  if (inside.startsWith('..') || isAbsolute(inside))
    throw new Error(`runner cwd leaves the pack directory: ${entry.cwd}`)
  return cwd
}
