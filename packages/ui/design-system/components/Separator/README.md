# Separator

1px 的线，取 line 色（跟菜单里的分隔线一条白线）；默认只是装饰，读屏不报。

## Provide

### Separator

其余属性透传给 Radix Separator.Root。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `orientation` | `'horizontal' \| 'vertical'` | `'horizontal'` | 横或竖。 |
| `decorative` | `boolean` | `true` | 真：只是画一道线；假：role=separator 与 aria-orientation，读屏知道这里分了区域。 |

## Composition

```
Separator
```
