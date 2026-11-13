# RollingText

数字逐位滚动：变了的那几位旧字滚出、新字滚入，涨往上、跌往下，整串闪一下涨色或跌色。

## Provide

### RollingText

旧字只在样式里画，不进文本：复制、读屏拿到的只有当前的完整数字。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `text` | `string` | — | 要显示的整串数字（含千分位、小数点）。 |
| `value` | `number` | — | 同一个数的数值，用来判断涨跌方向。 |
| `animate` | `boolean` | — | false 时直接换字不滚（十字线在看历史）；位数变了、距上次滚动不到 1 秒也直接换。 |

### rollSlots

纯函数 (text, from, rolling)：每一位的当前字，和滚出去的旧字。

## Composition

```
RollingText
```
