# ScrollArea

Radix 的自绘滚动条，4px 宽，平时不出现，指针到了这一块才出一条淡线（18% 墨色，指到滚动条上 32%）。调用方要给它一个确定的高。

## Provide

### ScrollArea

其余属性透传给 Radix ScrollArea.Root。给 Root 一个确定的高（或 max-height），内容比它高才滚。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `type` | `'hover' \| 'always' \| 'scroll' \| 'auto'` | `'hover'` | hover：指到才显示；always：一直；scroll：滚动时；auto：内容溢出就显示。 |
| `viewportClassName` | `string` | — | 给里面可滚动的 Viewport。 |

### ScrollBar

自己拼时用；orientation 默认 vertical。

## Composition

```
ScrollArea
  （内部：Viewport、ScrollBar 竖与横、Corner）
```

## Keyboard

- `Tab`：聚焦滚动区
- `↑ ↓ PageUp PageDown Home End`：滚动
