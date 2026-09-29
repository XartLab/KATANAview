# FEATURE-SPEC：Large Trades 气泡（v2 · 复刻 TapeDelta Large Trades 指标）

> 依据：TapeDelta Web App → Indicators → Large Trades。

| 项目 | 内容 |
|------|------|
| Feature | 大单气泡（Indicators → Large Trades） |
| Priority | P2 → 复刻范围内提为 P1 |

## 1. 视觉

- 两种风格：**Flat**（默认）—— "a solid, muted disc — clean pro-terminal look, the volume label sits crisp on top"；
  **3D** —— "the legacy radial-gradient bubble with a soft glow and specular highlight"。
- 颜色：买 = 青/蓝系（暗色主题偏冷），卖 = 红系；**Whale** 变体同色相但更实（alpha 更高），多个气泡重叠时先看到大单。
- 半径：在过滤窗口内**对数缩放**——最小可见单 = 最小半径（6px），最大 = 最大半径（22px），其余插值；`Bubble scale` 倍率（默认 100%）。
- 标签：气泡够大时在气泡内写 USD 缩写（`1.2M` / `450K`）。
- 气泡按成交价定位在对应 bar 的 x 中心，画在 chip 之上、十字光标之下。

## 2. 设置

| 键 | 取值 | 默认 |
|----|------|------|
| style | flat / 3d | flat |
| bubbleScale | 50–200% | 100 |
| minNotional / maxNotional | 对数双滑杆 | 自动（可见成交分位） |
| showLabels | bool | on |
| whaleThreshold | notional | 前 5% |

## 3. 验收

- 半径随 notional 对数单调；过滤窗口外不画；Flat 无渐变、3D 有径向渐变；标签在半径 ≥ 12px 时出现。
