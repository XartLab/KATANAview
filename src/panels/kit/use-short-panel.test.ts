// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { SHORT_PANEL_REM } from './use-short-panel'

// 矮面板的界线在脚本里（行高档位）和样式里（容器查询）各写一遍，数必须一样：差一点就会出现行已经压紧、工具条还没并的半截状态。
const css = (file: string) => readFileSync(new URL(`../../styles/${file}`, import.meta.url), 'utf8')

describe('矮面板的界线', () => {
  it('交易日志与账户面板的容器查询都用同一个数', () => {
    expect(css('journal.css')).toContain(`@container kc-jr (height < ${SHORT_PANEL_REM}rem)`)
    expect(css('ledger-accounts.css')).toContain(`@container account-panel (height < ${SHORT_PANEL_REM}rem)`)
  })
})
