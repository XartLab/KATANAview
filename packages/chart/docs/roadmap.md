# 路线

按优先级排。路线上的东西都还没做，不是已有功能；做完一项就从这里删掉，写进 CHANGELOG。

1. 多序列与多价格轴（对比品种、左右轴）。模型 / 视图 / 画法的分层已拆好（见 [架构总览](architecture/overview.md)），序列从 `model/chart-model.ts` 长出来。
2. 性能基准与包体积预算（数字只给开发用）；按基准做分窗格分级重画、密集 K 线简化（照 Vela 的 LOD：窄到一定程度只画影线，
   再窄按像素列合并）、文字宽度缓存。
3. 序列级小项：空档与逐根颜色、交互开关与格式化、OHLC 磁吸。
4. 绘图工具（走可画层）。
5. GPU 层：照 [决策记录 0006](architecture/adr/0006-gpu-via-threejs-orderflow-first.md) 的架子（整个工作区一个 three.js 渲染器），
   先给热力图与成交气泡用，再到足迹、TPO；K 线稳定后迁 GL，复用 `src/render/candle-geometry.ts` 的几何。
6. 回放、多图联动、存取状态。
