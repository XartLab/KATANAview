# ChangeText

涨跌幅文字：写成「+1.50%」，涨红跌绿（或涨绿跌红）跟根上的 data-updown，方向不只靠颜色。

## Provide

value（已经是百分数，1.5 就是 1.5%）与 digits（小数位，默认 2）；arrow 要不要加 ▲ ▼。

## Use

行情列表、品种搜索、工具条里的当日涨跌。盈亏金额用 PnlText。

## States

- 涨：带 + 号，颜色取 pnl-up；跌：带 - 号，颜色取 pnl-down。
- 平：舍入到 digits 位后是 0 就不带号、不着色，继承周围的字色。
- 根元素设 data-updown="cn" 时 pnl-up 与 pnl-down 互换（红涨绿跌），件不用改。

## Don't

- 不要自己写 is-up、is-down 类去着色。
- 不要把已经乘过 100 的值再乘一次。
- 没有行情时不要传 0，写 — 。
