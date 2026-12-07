---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-07-staged-team-delivery

[English](2026-12-07-staged-team-delivery.md) | 中文

## 概述

增加架构、原型与最终验收三阶段审批，保存完整 HTML 产物、成员验收报告及服务端管理的交付轮次。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-07-staged-team-delivery
baseline: false
changes:
  - root: "event:workspace-team/assignment"
    previous: "2026-12-05-role-team-workspace"
    after: "bd90626f3c5f1affbc3508f27869cd57870ddf00d1025e5c57e345fa79d3a400"
    decision: same-version
  - root: "event:workspace-team/delivery-workflow"
    previous: null
    after: "085de1830961da172d78b1ebaa7d105a0bd1cbdd0a1ecec3313d7db5039ce294"
    decision: same-version
  - root: "event:workspace-team/review"
    previous: "2026-12-05-role-team-workspace"
    after: "fe7fec8c7972060030826309a5bbb741a71d192c53a5d524b8fd0af382ecab37"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

没有 workspace-team/delivery-workflow 的日志保留原有审批和任务语义。分阶段工作开始前先持久化必需的采用标记；采用后不能删除标记或恢复为旧审批授权。不认识该事件名的读取器在恢复或修改前拒绝读取和写入，并保留原文件。新读取器继续解析旧记录，采用后要求明确阶段。审批和任务的可选字段记录精确的已批准基线及当前轮次报告引用。不移动、重写或删除已提交的 Session 文件代际，保持 Session 写入版本不变。

<a id="verification"></a>
## 验证

Vitest current-event-admission.spec.ts 的 5 项测试通过，其中模拟旧事件目录，验证必需的流程标记会使读写均被拒绝且文件字节及 inode 不变。workspace-tools.spec.ts 的 11 项测试通过，包含完整分阶段产物提交及精确原型基线引用。无密钥 SDK role-team-review 快照已刷新并成功回放。

<a id="dev-note"></a>
## 开发备注

无。
