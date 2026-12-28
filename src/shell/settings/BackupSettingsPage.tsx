// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import { liveServices } from '../../workspace/backup/backup-sources'
import { browserStorage, loadBatches } from '../../workspace/backup/import-batches'
import type { Context } from '../../workspace/backup/import-session'
import { BackupSection } from './BackupSection'
import { ImportCenter } from './ImportCenter'
import { ImportHistory } from './ImportHistory'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 导入与备份」（#2925，TSP Y07、Y08；骨架搬自 #2780）：备份（勾类别生成 ZIP）、导入（一个入口，先预览、同名逐条定、确认后写）、
// 导入记录（按批次撤回）。规则都在 src/workspace/backup/，这一页只管画与接线。导入记录存在浏览器的本机存储里，只在这台电脑上。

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
