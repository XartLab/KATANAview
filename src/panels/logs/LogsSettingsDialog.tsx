// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useState, useSyncExternalStore } from 'react'
import {
  LEVEL_NAMES,
  LOG_LEVELS,
  LOG_SOURCES,
  MAX_ROWS,
  MIN_ROWS,
  log,
  sourceDepth,
  type LogLevel,
} from '../../logging/log'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { optionsText } from '../kit/label-text'
import type { PanelContext } from '../kit/types'

// 日志设置（照 ATAS X 8.0.15 Logs settings，2026-10-11 实测，#232）：两页。
// 「日志级别」按来源树设级别，子来源默认继承上一级；「通用」设保留行数（ATAS 默认 1000）。
// ATAS 的 Keep days（写文件）和 Log keyboard 浏览器里不做。设置是整个页面共用的，不属于哪一个日志面板。

const PAGES = [
  ['level', msg`日志级别`],
  ['common', msg`通用`],
] as const
type Page = (typeof PAGES)[number][0]

const INHERIT = 'inherit'
// 函数：切语言后下一次渲染就是新的。
const levelChoices = (): readonly (readonly [string, string])[] =>
  LOG_LEVELS.map((level) => [level, LEVEL_NAMES[level]])

export function LogsSettingsDialog({ open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  const settings = useSyncExternalStore(log.subscribe, log.settings, log.settings)
  const [page, setPage] = useState<Page>('level')
  // 保留行数输入时每一位都是一个合法数字（15 → 150 → 1500），逐位生效会把日志裁到 15 行；所以先记着，离开输入框或按回车才生效。
  const [rows, setRows] = useState<number | null>(null)
  const commitRows = () => {
    if (rows !== null) log.setMaxRows(rows)
    setRows(null)
  }
  const close = () => {
    commitRows()
    onClose()
  }
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
      title={t`日志设置`}
      description={t({ message: '按来源设日志级别，设保留的行数。', context: 'tooltip' })}
      width={520}
      height={460}
      footer={
        <>
          <span className="k-spacer" />
          <Button variant="primary" onClick={close}>
            {t`关闭`}
          </Button>
        </>
      }
    >
      <div className="kc-logs-settings">
        <Segmented
          value={page}
          options={optionsText(PAGES)}
          onValue={(next) => setPage(next as Page)}
          label={t`日志设置页`}
        />
        {page === 'level' ? (
          <div className="kc-logs-levels" role="group" aria-label={t`按来源设级别`}>
            <p className="kc-logs-note">
              {t`来源的级别比这一条严重的才记；没设的继承上一级，最上面的「应用」默认是信息。`}
            </p>
            {LOG_SOURCES.map((source) => (
              <div key={source.id} className="kc-logs-level-row" style={{ paddingLeft: sourceDepth(source.id) * 18 }}>
                <span>{source.label}</span>
                <Select
                  label={t`${source.label}的级别`}
                  width={104}
                  value={settings.levels[source.id] ?? (source.parent === null ? 'info' : INHERIT)}
                  options={source.parent === null ? levelChoices() : [[INHERIT, t`继承`], ...levelChoices()]}
                  onValue={(next) => log.setLevel(source.id, next === INHERIT ? null : (next as LogLevel))}
                />
              </div>
            ))}
          </div>
        ) : (
          <div
            className="kc-logs-common"
            onBlur={commitRows}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitRows()
            }}
          >
            <label className="kc-logs-field">
              <span>{t`保留行数`}</span>
              <NumberInput
                label={t`保留行数`}
                unit={t({ message: '行', context: 'unit' })}
                min={MIN_ROWS}
                max={MAX_ROWS}
                step={100}
                value={rows ?? settings.maxRows}
                onValue={setRows}
              />
            </label>
            <p className="kc-logs-note">
              {t`超出时丢最旧的。日志只存在内存里，关掉页面就没了，要留就用工具条上的导出。范围 ${MIN_ROWS}–${MAX_ROWS}。`}
            </p>
          </div>
        )}
      </div>
    </ConsoleDialog>
  )
}
