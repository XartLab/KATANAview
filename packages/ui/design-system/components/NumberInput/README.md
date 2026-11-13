# NumberInput

数字框：打字、上下键、按住左右拖都能改值（Shift 粗调、Alt 精调），越界夹进范围；可带单位与「自动」值。

## Provide

value 与 onValue；min、max、step、unit；autoValue 与 autoText 做「自动」；label 是读屏名。

## Use

价格、数量、线宽这类要精确也要快调的数。

## States

- 默认、sm；禁用；非法（invalid）；自动。

## Don't

- 不要用 type=number 的原生输入代替它。
- 单位与「自动」的字由调用方传。
