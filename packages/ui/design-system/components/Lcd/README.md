# Lcd

LCD 读数窗：标签用点阵字，数字用 LCD 字；涨、跌、强调、警告四种数字色，没有数据写「—」。

## Provide

label 与 value（字符串，已经格式化好；null 表示没有数据）；tone、note、inline、fill 可选。

## Use

工具条与面板头里的关键读数：最新价、盈亏、回撤。

## States

- neutral 默认；up、down 跟涨跌色；accent 橙；warn 琥珀。
- value 为 null：灰色的「—」。

## Don't

- 不要把整张表塞进 Lcd：它是单个读数。
- 没有数据不要传 0。
