// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import { liveServices } from '../workspace/backup/backup-sources'
import { loadBatches } from '../workspace/backup/import-batches'
import type { Context } from '../workspace/backup/import-session'
import type { StoragePort } from '../workspace/model'
import { BackupSection } from './BackupSection'
import { ImportCenter } from './ImportCenter'
import { ImportHistory } from './ImportHistory'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 备份与导入」（#2777，TSP Y07、Y08）：上面按类别生成备份包，中间一个入口导入任何我们导出过的文件（先预览、冲突逐条定、确认后写），
// 下面是导入记录（按批次整批撤回）。规则都在 src/workspace/backup/，这一页只管画与接线。
// 导入记录存在浏览器的本机存储里（跟工作区存档一样只在这台电脑上），读写失败不报错，界面写出来。

const browserStorage: StoragePort = {
  getItem: (key) => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem: (key, value) => localStorage.setItem(key, value),
}

export function BackupSettingsPage({ controller, show }: SettingsPageProps) {
  const context: Context = useMemo(
    () => ({ controller, services: liveServices, storage: browserStorage }),
    [controller],
  )
  const [batches, setBatches] = useState(() => loadBatches(browserStorage))
  const reload = () => setBatches(loadBatches(browserStorage))
  return (
    <div className="kc-bk">
      {show('backup') && <BackupSection context={context} />}
      {show('import') && <ImportCenter context={context} onImported={reload} />}
      {show('history') && <ImportHistory context={context} batches={batches} onChanged={reload} />}
    </div>
  )
}
