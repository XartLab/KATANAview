// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { MAX_BASE, type AutoName, type Named } from './workspace-auto-name'

// 新建工作区的默认名按当前语言显示（#1506，规格 #1460 实现决定 7）：创建时不按当时的语言写死，只存标记（workspace-auto-name.ts），显示时再翻；
// 用户改过名（renameWorkspace 去掉标记）的照用户写的显示。文案归「新建数据的名字」一类（context newdata），受设置里「新建数据的名字」开关管。

/** 标记 → 当前语言的名字（调用时取当时的语言）。 */
export function autoNameText(auto: AutoName): string {
  if (auto.kind === 'tab') {
    const n = auto.n
    return t({ message: `工作区 ${n}`, context: 'newdata' })
  }
  const base = (typeof auto.of === 'string' ? auto.of : autoNameText(auto.of)).slice(0, MAX_BASE)
  return auto.kind === 'copy'
    ? t({ message: `${base} 副本`, context: 'newdata' })
    : t({ message: `${base} 导入`, context: 'newdata' })
}

/** 界面、日志、Agent 读回的工作区名：有自动名标记就按当前语言翻，否则就是存的名字。 */
export const workspaceName = (workspace: Named): string =>
  workspace.autoName ? autoNameText(workspace.autoName) : workspace.name
