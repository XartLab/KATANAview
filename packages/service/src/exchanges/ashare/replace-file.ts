// SPDX-License-Identifier: AGPL-3.0-only
// 整个换掉一个文件：先写临时文件再改名，进程中途退出不会留下半个文件。archive.ts 与 day-series.ts 共用。
// - 临时文件名带进程号和随机数：同一个数据目录可能同时有两个服务进程，名字相同会互相改掉对方写到一半的内容。
// - Windows 上目标文件正被别的进程（杀毒、索引、另一个服务）开着时，改名报 EPERM / EACCES / EBUSY，过一会儿就好，所以短暂再试几次。

import { randomBytes } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])
/** 改名失败后隔多久再试，毫秒；待定：共 0.75 秒，够别的进程读完一个存档文件。 */
const WAITS = [50, 200, 500]

export type ReplaceTools = {
  rename?: (from: string, to: string) => Promise<void>
  sleep?: (ms: number) => Promise<unknown>
}

export async function replaceFile(file: string, data: string | Buffer, tools: ReplaceTools = {}): Promise<void> {
  const move = tools.rename ?? rename
  const sleep = tools.sleep ?? delay
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  await mkdir(dirname(file), { recursive: true })
  try {
    await writeFile(temporary, data)
    for (let tried = 0; ; tried++) {
      try {
        return await move(temporary, file)
      } catch (error) {
        if (tried >= WAITS.length || !BUSY.has((error as NodeJS.ErrnoException).code ?? '')) throw error
        await sleep(WAITS[tried])
      }
    }
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}
