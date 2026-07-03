---
name: soak-qa
description: KATANAview 长时运行态视觉 QA——起 dev server 挂 N 分钟让 fixture 累积,再对热面板做截图套件+断言,专拦"跑久了才坏"的视觉退化(气泡糊屏/热力溢出/内存性能退化)。当用户说"soak"/"挂机测试"/"长时QA"或修完渲染类 bug 要验收时使用。
---

# Soak QA — 长时运行态视觉验收

**为什么存在**:即时截图 QA 拦不住累积型退化。实例:大单气泡按 240 上限累积,30 分钟后糊满全图——78 秒时的截图完全正常。凡是改了 orderflow-chart 引擎、kd-feed、footprint、热力图的渲染/数据累积逻辑,用这个流程验收。

## 流程

1. **起服**:`preview_start`(katanaview-dev,port 3000)。已在跑就复用。
2. **布景**:切到 Crypto订单流 工作区(热面板最密);命令行开 OFC 面板;确认 SEQ 在跳。
3. **基线**:立即对每个热面板截图(OFC/足迹图/流动性热力/DOM/Tape),记录 SEQ。
4. **浸泡**:挂 ≥10 分钟(preview_eval 的 sleep 上限 30s,用多次 25s eval 串联,或用 ScheduleWakeup/后台等待)。目标 SEQ ≥ 1200(500ms/tick ≈ 10 分钟)。
5. **复检**:同机位再截,逐面板对照基线:
   - OFC:live bar 高度是否仍与历史 bar 同量级;气泡是否稀疏(每 bar ≤3);热力是否钳在 bar 区间内
   - 足迹图:chart 是否仍撑满容器(塌陷检测:`.footprint-chart` 高度 > 100px);cell 是否清晰
   - 价格是否仍双向波动(取 3 个 30s 间隔样本,若单调=漂移回归)
   - console 零 error;`preview_eval` 读 `performance.memory.usedJSHeapSize`,较基线增长 >50% 即标黄
6. **报告**:基线/浸泡后截图并排 + 逐项 ✓/✗ + SEQ/内存数字。有 ✗ 先诊断根因再修,修完重跑本流程。

## 已知回归清单(每次必查)

- 气泡糊屏(engine.ts prints 累积)——每 bar ≤3 个气泡
- live bar 全高巨柱(y 轴被 live bar 撑爆)——live bar 波幅与历史 bar 同量级
- 全市场单边涨(genTrades 漂移)——30s 采样×3 必须有涨有跌
- 足迹图塌陷(容器高度)——.footprint-chart ≥100px
