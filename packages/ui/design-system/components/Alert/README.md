# Alert

嵌在页面里的一条说明（弹出的提示是 Toast）：左边一道 2px 色条标语气，第一个子元素是 svg 时当图标。

## Provide

### Alert

其余属性透传给 div。语气不能只靠颜色：标题或说明里要写字。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `tone` | `'default' \| 'ok' \| 'warn' \| 'danger'` | `'default'` | 色条与图标的颜色。 |
| `role` | `string` | — | 默认 warn 与 danger 是 alert（读屏马上读），default 与 ok 是 status；一直在页面里的可以传 note。 |

### AlertTitle / AlertDescription

都是 div。

## Composition

```
Alert
  svg（图标，可选）
  AlertTitle
  AlertDescription
```
