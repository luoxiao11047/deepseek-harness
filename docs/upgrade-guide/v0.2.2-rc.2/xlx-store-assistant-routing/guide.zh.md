---
kind: upgrade-guide
description: "客户端省略角色筛选条件时，DSH 按意图分派 XLX 门店业务请求。"
---

# XLX 门店助手分派

[English](guide.md) | 中文

## 变更

省略 `role` 时，`dsh_store_message` 由主智能体分派。需要明确意图时返回 `clarify_intent`，替代原先的 `select_role`。主智能体只考虑账号有权调用且已启用的助手。客户端传入 `role` 时，仍按该角色缩小分派范围。

## 迁移

1. 同时更新 XLX Auth 和 XLX Agent Team。
2. 向 `dsh_store_message` 提交 `question`。收到 `clarify_intent` 时请用户补充问题。收到 `select_stores` 时，等用户选店后带上对应的门店编号提交原问题。
3. 用已授权账号提出符合其中一个助手职责的问题，确认分派结果。
