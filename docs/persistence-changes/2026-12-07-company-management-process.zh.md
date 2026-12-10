---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-07-company-management-process

[English](2026-12-07-company-management-process.md) | 中文

## 概述

新增公司管理和流程必需事件，并为派单记录补充委托与流程尝试信息。流程记录保留待人工确认的工作结果与确切的任务证据。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-07-company-management-process
baseline: false
changes:
  - root: "event:workspace-team/assignment"
    previous: "2026-12-07-staged-team-delivery"
    after: "39af759f12518f8d2783680b883f27e166289a55ad48962140daef9edcad1410"
    decision: same-version
  - root: "event:workspace-team/management"
    previous: null
    after: "f1482879732204134a489c8719e313b2630ab95f4e86b5b672eeda26996ca885"
    decision: same-version
  - root: "event:workspace-team/organization"
    previous: "2026-12-07-company-organization-reviews"
    after: "d50c4fd97f2d9f44f0c90e87a236ce9e57989697ace7e1c891fd2ab1cb53a9f3"
    decision: same-version
  - root: "event:workspace-team/process"
    previous: null
    after: "5a4f4db4c300e7811718445dc5bacab9ada52d6dd5467f77e3fa5c9947be273f"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

写入程序使用必需的管理事件保存并刷盘总经理设置、部门负责人、头像和模板。旧组织类型可以表达可选的负责人和头像字段。写入程序通过管理事件记录这两个字段。流程派单需要已记入日志并获批的流程版本与尝试。待确认的工作保存证据及其任务标识与版本。返工后，未受影响的活动可以保留原派单的尝试编号，让服务沿用既有工作。缺少可选字段的历史流程保留原有路由和审批行为。不认识必需事件名称的读取程序会在解释或改写日志前拒绝相应会话。新版读取程序保留历史组织、评审与派单。投影从日志重建旧检查点。会话写入版本和 SQLite schema 版本保持不变。

<a id="verification"></a>
## 验证

team-workspace 的 workspace.spec.ts 和 recovery.spec.ts 共 44 项测试通过，包括负责人委托、头像引用访问、任务确认、拒绝过期证据，以及失败和退回后恢复时避免重复派单。团队工具套件共 20 项测试通过，包括在工作活动上设置结果确认的提案。JSONL 的 current-event-admission.spec.ts 共 9 项测试通过，覆盖拒读必需事件以及保留原存储字节与文件标识。

<a id="dev-note"></a>
## 开发备注

无。
