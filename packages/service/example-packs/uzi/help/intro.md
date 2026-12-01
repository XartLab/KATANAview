# UZI 研究包

把 [UZI-Skill](https://github.com/2233admin/UZI-Skill)（MIT，钉死提交 3a295334）的分析结果映射成四张数据集：评委共识（按流派）、估值摘要、催化剂日历、龙虎榜席位。

- **评委投票只是研究注解**：不进告警、纪律规则与下单。全员弃权的流派写「不可用」，不当中性。
- 运行器要 Python、akshare 与网络（UZI 自己抓数）；第一次对一只票要跑几分钟，之后读缓存。装之前 `node scripts/fetch-upstream.mjs` 克隆 UZI-Skill 到 vendor/。
- 每张表带来源（UZI-Skill 与提交）与时点（raw_data.json 的 fetched_at）。
