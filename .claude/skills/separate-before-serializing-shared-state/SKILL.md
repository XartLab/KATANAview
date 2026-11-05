---
name: separate-before-serializing-shared-state
description: "多个并发参与者可能写入同一文件、分支、键或状态对象时使用。先判断能否取消共享写入；只有单一共享对象确实是领域不变量时，才以锁、顺序阶段、独占所有权或原子操作串行化。"
---

# 先分离共享状态，再串行化

并发参与者可能共享可变状态时，先问它们是否真的需要修改同一个对象。无需共享就消除共享；确实共享时，通过结构实现串行访问。口头约定和工作说明不能替代并发控制。

并发写共享状态会产生间歇出现、难复现且难定位的竞态。

## 做法

1. **识别共享可变状态。** 包括多个参与者都读写的文件、共同推送的分支，以及同时被定义和消费的接口契约。
2. **先尝试取消共同写入目标。** 判断它们需要一个规范对象，还是分别发布独立事实。为每个参与者提供自己拥有的文件、键、分支或状态目录，只在读取和报告边界合并。两个工作者各写同一份 `state.json` 中不同的 `lastX` 字段仍然是共享修改；分别写 `indexer-state.json` 与 `metrics-state.json` 才消除了该共同写入目标。
3. **只有共享写入确属不变量时才串行化。** 使用可靠锁文件、顺序阶段、单写入者或原子比较并交换等机制，并核实存储系统实际提供的保证。把“需要加锁”当成待审视的设计信号，不直接当成默认答案。

以上文件名是说明共享边界的通用示例，不要求项目采用这些名称。

## 来源

依据 [cursor/plugins pstack 的 principle-separate-before-serializing-shared-state](https://github.com/cursor/plugins/blob/4dd1d05818d19792e7cd6e818f1667f95f7e1dbe/pstack/skills/principle-separate-before-serializing-shared-state/SKILL.md) 适配，固定版本 `4dd1d05818d19792e7cd6e818f1667f95f7e1dbe`。本文记录上游方法及跨宿主适配，不表示已在当前项目执行或验证。
