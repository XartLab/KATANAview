---
name: why
description: "调查代码为什么这样设计、选择依据、历史回退、事故或阈值来源时使用 why；按可访问证据类别调查并区分事实与推断。"
---

涉及工具、并行、模型、历史记录或外部写入时，先读 [宿主适配](references/host-adapter.md)，以当前可用能力和已有授权为准。

# 调查设计和历史原因

先读 [证据与信心规则](references/epistemics.md)。明确目标代码和问题，建立文件、符号、版本、提交、PR 和关联工单的共同上下文。使用当前 Git、连接器或其他已授权接口读取历史；缺失完整历史时说明限制，不假定 gh 一定存在。

## 覆盖证据

根据实际工具清单识别这些类别：源码与审查历史、工单、长文档、团队讨论、运行监控、错误追踪、产品分析数据。只检索当前问题相关且已获准访问的资料。完整历史调查逐项说明已搜索、无结果、不可访问或有理由不相关；范围明确的小问题可以在足够证据处停止。

按独立证据源分派只读调查，使用 [调查模板](references/investigator-prompt.md) 和 [证据源说明](references/source-playbook.md)。接口示例只作为方法，不把不存在的 MCP 名称当可调用工具。防御性代码另读 [事故调查](references/sources/incident-postmortem.md)。无并行能力时依次执行同样的问题。

## 综合结论

按 [综合模板](references/synthesizer-prompt.md) 核实引用并整理：问题、代码范围、找到的事实、合理推断、竞争假设、未知项、查询过的来源与信心。空结果也是结果；不把最新提交自动视为唯一解释，不删除必要的不确定性措辞。

如果调查服务于后续改动，给出应该保留、可以改变、应避免的做法及风险。使用 [how](../how/SKILL.md) 补运行机制，不能用合理故事冒充历史证据。

## 来源

改编自 [cursor/plugins 固定版本](https://github.com/cursor/plugins/blob/4dd1d05818d19792e7cd6e818f1667f95f7e1dbe/pstack/skills/why/SKILL.md)，MIT。方法说明不代表当前项目已执行或通过验证。
