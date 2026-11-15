// SPDX-License-Identifier: AGPL-3.0-only
import { DateTimeInput as DateTimeInputBase } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { ComponentProps } from 'react'

// 日期时间输入（#368）：回放起点、转到日期、自定义区间、日志过滤、补录成交共用这一个。件本体与说明在 @katana-ui/react 的 DateTimeInput（#1860）；
// 这一层补上界面语言：读屏名与按钮名跟界面语言走，给 react-aria 的语言中文界面用 zh-CN，英文界面用 en-CA（浏览器语言不参与）。

type Props = Omit<ComponentProps<typeof DateTimeInputBase>, 'labels' | 'locale'>

export function DateTimeInput(props: Props) {
  const { t, i18n } = useLingui()
  return (
    <DateTimeInputBase
      {...props}
      locale={i18n.locale === 'en' ? 'en-CA' : 'zh-CN'}
      labels={{
        date: (label) => t`${label}的日期`,
        pickDate: (label) => t`选${label}的日期`,
        calendar: (label) => t`${label}的日历`,
        time: (label) => t`${label}的时刻`,
        previousMonth: t`上个月`,
        nextMonth: t`下个月`,
      }}
    />
  )
}
