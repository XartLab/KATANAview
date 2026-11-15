// SPDX-License-Identifier: AGPL-3.0-only
// 各类别共用的小东西：项 id 的写法、读 JSON 文件。
import { z } from 'zod'
import { LIMITS } from '../limits.ts'
import { PackError, type PackFiles } from '../types.ts'

/** 类别内的项 id：字母数字开头，可含点、下划线、短横线。 */
export const itemId = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, '项 id 要字母数字开头，只含字母、数字、点、下划线、短横线')
/** 包里的文件路径（相对包目录）；出界与符号链接在读的时候查（files.ts）。 */
export const packPath = z.string().min(1).max(LIMITS.pathChars)

export async function readJson(files: PackFiles, path: string): Promise<unknown> {
  const text = await files.readText(path)
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new PackError(`${path} 不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 文件内容按 schema 校验，问题逐项写出路径。 */
export function parseFile<T>(schema: z.ZodType<T>, value: unknown, path: string): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  throw new PackError(
    `${path} 的内容不合格`,
    result.error.issues.map((issue) => `${issue.path.join('.') || '(根)'}：${issue.message}`),
  )
}
