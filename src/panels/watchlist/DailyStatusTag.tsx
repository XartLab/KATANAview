// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { DailyEntry } from '../../connections/sources/daily-prepare'

// 自选行上的缺日 K 标记（TSP W19 的「补齐中 / 待配置 / 待数据」）：放在品种名后面、不占列宽；悬停说原因，点一下重试。
// 不加动效：自选是高频刷新的面（AGENTS.md 界面技能的取舍），「补齐中」靠字说，不靠转圈。

type Tone = 'busy' | 'config' | 'data'

/** 本地时区的 HH:MM:SS。 */
const clock = (time: number): string => {
  const date = new Date(time)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function DailyStatusTag({ entry, onRetry }: { entry: DailyEntry; onRetry: () => void }) {
  const { t } = useLingui()
  const days = entry.days ?? 0
  let tone: Tone
  let label: string
  let why: string
  switch (entry.state) {
    case 'preparing':
      tone = 'busy'
      label = t({ message: '补齐中', context: '日K' })
      // 服务不中途报取了几段（补齐是一个请求），这里只写真知道的：什么时候开始的、为什么可能慢
      why =
        entry.since === undefined
          ? t({
              message: '正在补近一年的日 K：后台优先级，实时行情与正在看的图先走，可能要几十秒；已有的数据照常看',
              context: 'tooltip',
            })
          : t({
              message: `${clock(entry.since)} 开始补近一年的日 K：后台优先级，实时行情与正在看的图先走，可能要几十秒；已有的数据照常看`,
              context: 'tooltip',
            })
      break
    case 'unsupported':
      tone = 'config'
      label = t({ message: '待配置', context: '日K' })
      why =
        entry.reason === 'no_hard_links'
          ? t({
              message: '数据目录所在的磁盘不支持硬链接（如 exFAT），换到 NTFS、ext4、APFS 的磁盘才能存日 K',
              context: 'tooltip',
            })
          : entry.reason === 'lock_failed'
            ? t({
                message: '本地仓库的写入锁建不了，现在补不了日 K，每隔一会儿自动再试，原因见本机服务的日志',
                context: 'tooltip',
              })
            : entry.reason === 'read_only'
              ? t({ message: '本地仓库被别的进程占着，只能读不能写，补不了日 K', context: 'tooltip' })
              : t({
                  message:
                    '这个品种的数据源不在本机服务里（或没装配），补不了日 K：在「连接」里接一个能给它日 K 的数据源',
                  context: 'tooltip',
                })
      break
    case 'no_data':
      tone = 'data'
      label = t({ message: '待数据', context: '日K' })
      why = t({ message: '数据源没给这个品种近一年的日 K（新股、长期停牌，或源不支持）', context: 'tooltip' })
      break
    case 'failed': {
      tone = 'data'
      label = t({ message: '待数据', context: '日K' })
      const reason = entry.reason || t`没给原因`
      why = t({ message: `上次补日 K 失败：${reason}`, context: 'tooltip' })
      break
    }
    default:
      tone = 'data'
      label = t({ message: '待数据', context: '日K' })
      why = t({ message: `近一年的日 K 缺 ${days} 个交易日`, context: 'tooltip' })
  }
  const busy = tone === 'busy'
  const hint = busy ? why : t({ message: `${why}。点一下重试`, context: 'tooltip' })
  return (
    <button
      type="button"
      className={`kc-wl-daily is-${tone}`}
      title={hint}
      aria-label={t`日 K：${label}。${hint}`}
      disabled={busy}
      onClick={(event) => {
        // 行点一下是在图上打开：这里只重试
        event.stopPropagation()
        onRetry()
      }}
    >
      {label}
    </button>
  )
}
