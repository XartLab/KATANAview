# DotMatrix

点阵纹理：SVG 的 pattern，4 实 2 空的方点，点距 6；用来填面、做条形的底纹。

## Provide

id（pattern 的 id，页上唯一）与 color（默认顺序色 seq-300）。放进 svg 的 defs，再用 fill="url(#id)"。

## Use

回撤面、点阵条、不占色的纹理。

## States

- 默认顺序色；color 可换成任一 token。

## Don't

- 不要写色值，传 var(--token)。
- 同一页上不要重复同一个 id。
