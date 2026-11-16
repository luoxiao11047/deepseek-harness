---
kind: upgrade-guide
description: "XLX Auth 的普通用户默认角色编码为 user。"
---

# XLX Auth 默认用户角色

[English](guide.md) | 中文

## 变更

XLX Auth 初始化 `admin` 和 `user`。升级时将 `member` 迁移为 `user`，保留绑定账号、权限和授权。如果已存在 `user`，两个角色各自保留原有绑定和授权。

## 迁移

1. 备份 XLX Auth 的 SQLite 账号数据库，升级 `dsh-xlx-auth` 后重启 Web。如果需要运行旧版插件，先恢复备份。
2. 在「用户权限 → 管理角色」确认 `user` 角色及其授权。如果 `member` 已迁移，将引用原角色编码的脚本改为使用 `user`。
