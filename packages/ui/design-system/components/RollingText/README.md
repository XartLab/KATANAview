# RollingText

滚动数字：值变了，变的那几位旧字滚出、新字滚入，涨往上、跌往下，整串闪一下涨色或跌色。

## Provide

text（格式化好的字）、value（数值，用来判涨跌）、animate。距上次滚动不到 1 秒直接换字。

## Use

低频变化的读数（最新价、净值）。逐笔刷新的表格不用。

## States

- animate 为假：直接显示 text。
- 涨：k-flash-up；跌：k-flash-down。

## Don't

- 不要用在每秒几十次刷新的格子里。
