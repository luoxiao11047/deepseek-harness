---
kind: upgrade-guide
description: "XLX Auth 从 database.json 读取 Doris 门店目录设置。"
---

# XLX Auth 门店目录配置

[English](guide.md) | 中文

## 变更

XLX Auth 从插件 `index.js` 同目录的 `database.json` 加载 Doris 门店目录设置。启动时会拒绝原有的内嵌 `storeDirectory` 键。

## 迁移

1. 将账号配置目录中的 `database.json` 移到已安装插件的 `index.js` 同目录。源码运行时使用 `plugins/xlx-auth/database.json`。如果账号配置中有内嵌的 `storeDirectory`，将其字段复制到新文件顶层并删除原键。
2. 重启 Web。从未配置目录的部署可跳过文件迁移。
3. 用管理员账号打开「用户权限 → 管理用户」，点击用户行的「门店授权」，确认「添加门店」能加载目录。
