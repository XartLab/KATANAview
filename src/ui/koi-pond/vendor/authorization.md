# 授权说明（锦鲤池）

这个目录里的源码来自没有许可证文件的上游。本文件记下它的来历和我们为什么可以用，代替"许可证全文"；
`scripts/check-license.mjs` 的 `VENDORED` 里它的标识是 `LicenseRef-KoiPond-Attribution`（SPDX 的自定义标识，含义就是本文件）。

## 事实

- 作者：Dao Ho（GitHub [`Dao-Ho`](https://github.com/Dao-Ho)），原作品是他的个人站 daoho.dev 首页的字符锦鲤池。
- 上游仓库：[`Dao-Ho/Design-Portfolio`](https://github.com/Dao-Ho/Design-Portfolio)，目录 `src/app/components/koi-pond/`。
  **仓库里没有 LICENSE 文件**（2026-10-27 读取，无法在这里确认作者是否在别处另行声明过许可证，待核对）。
- 没有许可证意味着法律上默认保留所有权利；本目录不声称上游给过任何许可。
- 用户的 fork：[`2233admin/portfolio`](https://github.com/2233admin/portfolio)，分支 `feat/gate-moods`，提交 `3d8c838`。
  fork 里在 Dao Ho 的基底（提交 `7fe372a`）上加了状态联动、一石入水、鱼跃、黄金锦鲤等，由 Claude 为用户写成，不是 Dao Ho 的代码。

## 决定

2026-10-27，用户（本仓库的维护者）决定：**注明出处直接使用**。用户说作者确认过开源（此项为用户转述，没有成文凭据）。

据此：

1. 这个目录里每个文件的头都写 `SPDX-License-Identifier: LicenseRef-KoiPond-Attribution` 和上游路径；
2. 来历、署名、本地改动写在同目录的 [README.md](README.md)，并记进仓库根目录的 `THIRD_PARTY_NOTICES.md`；
3. 目录外我们自己写的文件（`KoiPond.tsx`、`koi-palette.ts`、测试）按本仓库的 AGPL-3.0-only；
4. 作者署名与链接不得去掉。

## 要补的

这不是长久的授权。请作者在上游加一份与 AGPL-3.0 兼容的许可证（MIT 之类），或给成文授权；拿到后把全文放进本目录，
把 `VENDORED` 里的标识换成真实的 SPDX 标识，各文件头跟着改，并更新 `THIRD_PARTY_NOTICES.md`。作者要求撤下时，删掉整个 `src/ui/koi-pond/`。
