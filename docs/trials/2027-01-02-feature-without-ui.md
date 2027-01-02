# 功能写完但没接界面

- **想解决什么：** 补齐 Pine 回测功能
- **试了什么：** 在一条分支上连着写约 2.5 万行引擎功能，界面留到最后（`feat/pine-tv-features`）
- **前后实测：** 本机在 `bfcce8c0c` 上跑 `cargo test --release` 三组共 14 条全过（`tv_vbt_features` 8、`walk_forward_parity` 3、`sweep_service_parity` 3），用户能用到的是 0 项
- **留还是弃：** 引擎代码拆小 PR 再用，做法弃
- **下次别再：** 界面上点得出来才算完成，一件一个 PR。
