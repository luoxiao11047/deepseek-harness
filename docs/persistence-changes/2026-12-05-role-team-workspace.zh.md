---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-05-role-team-workspace

[English](2026-12-05-role-team-workspace.md) | 中文

## 概述

在协调者 Session 上记录手动配置的角色团队名册、准确版本的需求审核和幂等任务派发检查点。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-05-role-team-workspace
baseline: false
changes:
  - root: "event:workspace-team/assignment"
    previous: null
    after: "086dae22293ad57503cc98f1fae077abb2deebc611b1fd5ba7c5bc1b41883ba4"
    decision: same-version
  - root: "event:workspace-team/configure"
    previous: null
    after: "320ada753c4ac8b18cfba44eb8db63343665e4d1f14528e533d77c5e78c10f32"
    decision: same-version
  - root: "event:workspace-team/review"
    previous: null
    after: "3dbe50f5b6b4a32d435d7a6c5192554bff35fc8c47fe07b919fd09d3fd8dd729"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

现有日志不包含新增事件判别值，其含义保持不变。新读取方对这些日志初始化未启用的空角色工作区。不认识新增判别值的读取方通过现有必需事件检查拒绝角色团队日志，不会静默丢弃名册、审批或投递权限。事件名称能区分新记录，不支持的读取方会安全拒绝，因此保持写入版本不变。

<a id="verification"></a>
## 验证

team-workspace 的十二个测试通过，覆盖真实 JSONL 重启、独立模型路由、并发派发与审核决定、真实成员消息历史、中断、插件替换和任务所有权回收。workspace-tool 的九个测试通过，覆盖待审核或过期审批拒绝以及真实成员消息的接收方检查。

<a id="dev-note"></a>
## 开发备注

无。
