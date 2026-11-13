# Slider

滑块：在一段数值里选一个值或一个区间，拖动跟手，松手吸附到步进。

## Provide

value（数组：一个值或两个端点）、min、max、step、onValueChange，每个滑钮的 thumbLabels。

## Use

数值有范围而且大概就行时用；要精确数字用 Input。

## States

- 单值、区间、禁用。
- 键盘 ← → 走一格。

## Don't

- 滑钮必须有 thumbLabels。
