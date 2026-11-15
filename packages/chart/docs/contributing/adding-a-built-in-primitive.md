# 加一个内置可画层

引擎自带的图上元素（极值标注、最高最低、动量箭头、脉冲）都是可画层。加新的内置元素也照这个做，不在 `render/` 或 `view/` 里硬写。

## 步骤

1. **先查**参考产品里这个元素的样子与取值，出处写进注释。
2. **一个文件一个可画层**：在 `src/primitives/` 新建 `my-thing.ts`，导出 `myThingPrimitive(): ChartPrimitive`。
   - 用 `scope` 画（见 [可画层](../user/primitives.md)）；画布基本件（`strokeRow`、`withAlpha`）从 `render/canvas.ts` 拿，
     跟 K 线对齐用 `scope.column(index)`。
   - 自己读 `scope.options` 决定画不画；需要开关就在 `model/types.ts` 的 `ChartOptions` 与 `DEFAULT_OPTIONS` 里加选项。
   - 会动的：`layer: 'top'`，实现 `animating(now)`；动效常数放 `motion/motion.ts`。
3. **挂上**：加进 `src/primitives/builtins.ts` 的 `builtinPrimitives()`。
4. **测试**：`src/primitives/builtins.test.ts` 用记录型画布断言；外观有变的在 `e2e/visual.spec.ts` 加读画布像素的断言。
5. 更新 [选项](../user/options.md)，在 KatanaConsole 根目录用 `bun run changelog:new` 记一条 CHANGELOG 片段（项目选 `chart`）。
