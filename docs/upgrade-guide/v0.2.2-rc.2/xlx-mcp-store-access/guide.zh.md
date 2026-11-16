---
kind: upgrade-guide
description: "XLX Auth 要求普通 MCP 账号至少拥有一家门店的授权。"
---

# XLX MCP 门店授权

[English](guide.md) | 中文

## 变更

普通账号没有直接或角色门店授权时，XLX Auth 的 `/mcp` 返回 HTTP 403（`no-authorized-stores`，无授权门店）。已有 OAuth 令牌在下一次请求时也受此限制。拥有 `admin` 角色的账号可以在没有门店授权时使用 MCP。

## 迁移

1. 在「用户权限 → 管理用户」或「管理角色」为需要使用 MCP 的普通账号至少授权一家门店。
2. 用该账号的 MCP 客户端调用 `dsh_list_sessions` 验证访问。如果返回 `no-authorized-stores`，检查账号的直接授权和角色分配。
