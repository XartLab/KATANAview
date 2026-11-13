# PnlText

盈亏文字：文字由调用方格式化好，方向由数值的符号定，涨跌色跟 data-updown。

## Provide

value（数字或字符串，只用来定方向）与 children（格式化好的字：币种、位数、符号由调用方定）；tone 可以盖掉方向；as 可换成 strong。

## Use

持仓盈亏、统计卡里的盈利与亏损额。涨跌幅用 ChangeText。

## States

- 盈：pnl-up；亏：pnl-down；零或没有值：不着色。
- 亏损额写成正数时传 tone="down"。

## Don't

- 不要在件里拼币种与位数，由调用方传。
- 不要用颜色以外没有符号或箭头的写法表达盈亏。
