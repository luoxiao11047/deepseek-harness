---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-07-company-organization-reviews

[English](2026-12-07-company-organization-reviews.md) | 中文

## 概述

增加用于记录已接受公司组织快照和带范围交付评审的必需事件。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-07-company-organization-reviews
baseline: false
changes:
  - root: "event:workspace-team/deliverable-review"
    previous: null
    after: "e448d78f6ac75296e52315394b346884b01d19eaf04e7b0c535cc9c97ea2385a"
    decision: same-version
  - root: "event:workspace-team/organization"
    previous: null
    after: "17b72303845871951547db41bd891d27bd455bef533abef9f2010318af68cd32"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

不认识任一必需事件的读取程序会在读写前拒绝相应会话。新版继续按原义回放历史名单和评审事件。审批决定沿用提案的事件类型，并原样保留所记录的范围与产物。重新打开会话后，组织快照保留已接受的部门职责与成员归属。投影从日志重建旧检查点。会话写入版本和 SQLite schema 版本保持不变。

<a id="verification"></a>
## 验证

team-workspace 的 workspace.spec.ts 和 recovery.spec.ts 共 33 项测试通过，覆盖新建与恢复会话的部门快照、已记录的成员派单部门职责、已批准带范围交付物的恢复，以及旧版待审批提案的审批。

<a id="dev-note"></a>
## 开发备注

无。
