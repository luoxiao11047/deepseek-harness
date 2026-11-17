---
kind: upgrade-guide
description: "XLX Auth 在账号数据库中加入 WeKnora 配置和知识库授权。"
---

# XLX Auth 知识库授权

[English](guide.md) | 中文

## 变更

XLX Auth 在 SQLite 账号数据库中写入 WeKnora 本地目录、连接配置和知识库授权，保留已有账号、角色和门店授权。旧版插件无法打开迁移后的数据库。

每条用户授权或角色授权均适用于整个知识库。此前设置的知识库门店分类不再参与校验。升级前，请检查原先依赖门店分类限制访问的知识库授权。

## 迁移

1. 安装新版插件前备份 XLX Auth 的 SQLite 账号数据库。重启 Web 完成迁移。
2. 在「用户权限 → 管理知识库」保存并同步 WeKnora 连接。在对应用户或角色的「知识库授权」为知识库添加授权。
3. 从四个 `knowledge_*` MCP 工具的请求中移除 `storeIds` 和 `afterStore`。调用 `knowledge_libraries` 验证访问权限。
4. 如需运行尚未支持知识库授权的旧插件，先恢复备份。
