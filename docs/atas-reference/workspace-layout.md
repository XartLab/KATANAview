# ATAS Capture: 工作区/布局壳(Workspace Shell)

来源:用户真机 ATAS X(crypto 版,OkxPerpFutures,底层 Devexperts)5 张全屏截图,2026-07-04。
这是工作区层的黄金样本——**对标优先级 ①**。

## 1. User Intent

一屏组织完整交易上下文:图表(footprint/profile)+ 市场深度 + 磁带 + 统计 + 网页,按品种/策略分成多个顶层 Tab,随手重组不打断盯盘。

## 2. 结构模型(核心发现)

```
窗口
└─ 顶层 Tab(工作区:通用 / GC RangeUS / Tab 3 …)
   └─ 分割布局(splits,自由拖分格子)
      └─ 每个格子 = Tab 组(container tab stack)★差距核心
         └─ widget(任意页面皆可叠入同一格):
            图表 / 市场深度 / 智能磁带 / Bid-Ask Tape / 所有价格 /
            Heatmap / 复制交易 / 表格(账户/合位/订单/交易/交易日志)/ 网页
```

- **每个容器底部有自己的 tab 条**(实拍:`合位-Active | 统计数据 | Bid/Ask Tape | 市场深度 | 网页`;`ES M5 chart | NQ M5 chart | GC M5 chart | ETH-USDT-SWAP 1m`)
- **整页级 widget 与图表 widget 同级**:统计数据(完整 journal 页)、网页(嵌 TradingView)都只是 tab 组里的一页
- **两级新建菜单**:`新小部件 > 表格 > 账户/合位/订单/交易/前往交易日志`;顶层还有 新标签/新窗口
- **空态引导**:空 tab 显示"添加所需的组件 → [新小部件]";空图表 widget 显示"选择一个期货合约、加密货币对或股票以激活 → [选择乐器]"

## 3. Visual Priority

第一眼:当前活跃格子的主图/DOM。tab 条极窄(约一行字高),不抢注意力。价格轴/现价 pill 全局同色系。多格子密铺零留白。

## 4. Interaction Priority(从截图推断+已知 ATAS 惯例)

- tab 拖拽:widget 可在格子间拖移、拖出成新分割、叠进别的格子(Devexperts docking 标准行为,推断)
- 每 widget 头部:品种@数据源(`ETH-USDT-SWAP@OkxPerpFutures`)、周期 pill 组(M5 H1 D M15)、DOM Trader 下拉、指标按钮、设置齿轮、全屏、关闭
- 顶层 Tab:重命名/关闭/新建;新窗口=多显示器场景

## 5. State Model

空 tab(引导)/ 空 widget(选乐器引导)/ 活跃格子高亮 / 每 widget 独立品种+周期(联动组另论)/ 统计页零数据态(0 交易也完整渲染)

## 6. 对 KATANAview 的差距判定(2026-07-04)

| 能力 | ATAS X | KATANAview 现状 |
|------|--------|-----------------|
| 顶层工作区 Tab | ✓ | ✓ 已有 |
| 格子=Tab 组(任意页面合成 tab) | ✓ | ✗ RGL 一格一 widget——**差距核心** |
| 整页 widget(统计/网页)进格子 | ✓ | 半:WEB 面板有,JRNL 未整页化 |
| 两级新建菜单+空态引导 | ✓ | ✓ 已有(7f13451) |
| 新窗口(多屏) | ✓ | ✗ 不做(demo 阶段) |
| widget 目录丰富度 | ~10 类 | **39 面板,我们更强** |
| GO bar/单主时钟/Evidence | ✗ 没有 | ✓ **我们独有** |

## 7. 定案(用户确认 2026-07-04;当日二修)

- **Dockview 否决(用户实测评测:组件不如现用的好用,体验差)——此决策已锁,不再重提**
- 壳=**演进现有组件**:RGL 网格保留(格子拖拽/缩放),新增自研 **PanelContainer(Tab 组容器)**:RGL item = 容器,容器带一行高 tab 条,内叠任意 PanelInstance(含统计整页/网页)
- `PanelInstance` 增加 `containerId`;存档 v2 = RGL 布局 + 每容器 tab 栈 + group/config
- v1 tab 操作走菜单(本格新增 tab / 移到其他格子 / 拆出新格子);tab 自由拖拽停靠手感后置打磨
- PanelSpec 注册表(#5)不动;#7 联动组 / #8 设置抽屉语义不变
- 统计页(JRNL 升格)、网页保持整页 widget

## 8. Anti-patterns

- 格子里塞不进第二个 tab = 回到旧模型,不许
- tab 条高度超过一行字 / 抢视觉
- 布局序列化丢 tab 叠放关系(只存网格坐标)

## 9. 文档没有的(需用户后续手感样本)

- tab 拖拽的吸附手感(dock 提示区大小/延迟)
- 活跃格子的高亮强度
- 双击 tab / 中键关闭等快捷行为是否需要
