---
kind: upgrade-guide
description: "XLX Auth 增加账号昵称存储，OAuth 授权页和个人工作区改为显示昵称。"
---

# XLX 账号昵称

[English](guide.md) | 中文

## 变更

XLX Auth 将账号 SQLite 数据库升级到版本 10，并增加可选字段 `users.nickname`。OAuth 确认页和账号专属工作区显示昵称。未设置昵称的账号显示系统生成的名称。登录和权限校验继续使用用户名识别账号。

## 迁移

1. 升级前备份 XLX Auth 配置中 `database` 指定的 SQLite 账号库。回退到旧版插件时使用该备份。
2. 使用新版 XLX Auth 启动 DSH，完成数据库迁移。已有账号、工作区记录和会话关联继续使用。账号专属工作区标题会同步为账号昵称。
3. 在「用户权限 → 用户管理」设置昵称，并在 OAuth 授权页和该账号的工作区核对显示结果。
