// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'

/** 导入预览的第一句：解析出几笔成交、涉及几个品种。每个数字只显示一次，名词用 plural；英文的语序在这一句里。 */
export function ImportSummary({ rows, instruments }: { rows: number; instruments: number }) {
  return (
    <>
      {t`解析出`} <b>{rows}</b> {t`${plural(rows, { other: '笔成交' })}，涉及`} {instruments}{' '}
      {t`${plural(instruments, { other: '个品种' })}。`}
    </>
  )
}
