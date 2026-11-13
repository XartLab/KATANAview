# Progress

4 高的细条，填充走 snappy 弹簧滑到新位置；不知道进度（不给 value）是一块来回滑的不确定条。

## Provide

### Progress

其余属性透传给 Radix Progress.Root。读屏要一个名字：传 aria-label。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `value` | `number \| null` | — | 0 到 max；不给或 null 是不确定态（没有 aria-valuenow）。 |
| `max` | `number` | `100` | 满格的值。 |
| `tone` | `'default' \| 'ok' \| 'warn' \| 'danger'` | `'default'` | 只改填充的颜色；状态别只靠颜色，旁边写字。 |

## Composition

```
Progress
  （内部：Progress.Indicator）
```
