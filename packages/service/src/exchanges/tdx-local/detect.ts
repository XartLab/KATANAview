// SPDX-License-Identifier: AGPL-3.0-only
// 本地通达信的探测器（决策记录 0062 第 2 条）：安装程序的默认文件夹里有 vipdoc、且里面下载过日线，才算探到。
// 装了但没做过「盘后数据下载」的没有 vipdoc，连了也没数据，不报。交给界面的是 vipdoc 的完整路径。

import type { DetectProbes, Detector } from '../../connection-detect.ts'
import { resolveVipdoc } from './vipdoc.ts'

/** 默认安装的文件夹名：64 位版 new_tdx64（2026-12-30 在一台装着它的 Windows 上看到），32 位版 new_tdx（同添加表单里的例子）。 */
const FOLDERS = ['new_tdx64', 'new_tdx'] as const
/** 只看这几个盘符的根目录，不整盘找（起步值，待定：装在别处的在表单里自己填路径）。 */
const DRIVES = ['C', 'D', 'E', 'F'] as const

export function tdxLocalDetector(
  probes: Pick<DetectProbes, 'platform'>,
  resolve: (path: string) => Promise<string> = resolveVipdoc,
): Detector {
  return {
    provider: 'tdx-local',
    async detect() {
      if (probes.platform !== 'win32') return null
      for (const drive of DRIVES)
        for (const folder of FOLDERS) {
          const path = await resolve(`${drive}:\\${folder}`).catch(() => null)
          if (path !== null) return { provider: 'tdx-local', summary: path, fields: { path } }
        }
      return null
    },
  }
}
