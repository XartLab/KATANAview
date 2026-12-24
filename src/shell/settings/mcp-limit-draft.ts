// SPDX-License-Identifier: AGPL-3.0-only
// 令牌行里每分钟上限的草稿与服务值的对账（#3050 审查）。纯函数，McpTokens.tsx 的 TokenRow 在服务值变了的那次渲染里调。
// 服务值变了有两种来由：自己发出的保存回来了，或外面改的（别的窗口、重读列表）。只有用户在上次见到服务值之后没再改过（草稿还等于它），
// 才拿新值覆盖草稿；用户已经接着改了，就留着草稿，它会在停手后照常去保存。不然 120 → 60 发出去、回来之前又改成 70，
// 60 的回答会把框改回 60，70 的保存也跟着没了。

/** draft：框里现在的值；seen：上次见到的服务值；incoming：服务刚回来的值。 */
export const nextDraft = (draft: number, seen: number, incoming: number): number => (draft === seen ? incoming : draft)
