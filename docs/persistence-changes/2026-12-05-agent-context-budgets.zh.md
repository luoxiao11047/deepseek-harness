---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-05-agent-context-budgets

[English](2026-12-05-agent-context-budgets.md) | 中文

## 概述

在模型选择、请求头和角色团队成员模型中持久保存各Agent的显式上下文预算，并添加必读预算语义标记。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-05-agent-context-budgets
baseline: false
changes:
  - root: "event:context-budget/required"
    previous: null
    after: "a632e83982ebd82d43ce2d3d099f6055256e7ea9062e94ffbb7534d8bda52049"
    decision: same-version
  - root: "event:model/selection"
    previous: "2026-09-11-initial"
    after: "dba2210e7f9fabe64ec168c5da2f0bfa2afcf7eec78846ffc208c9905117951b"
    decision: same-version
  - root: "event:request/header"
    previous: "2026-09-16-session-format-v4"
    after: "318b5f2f245c32e29c1e5da074a7e53bd8d595f98597f1bd3dee62ae63c9b865"
    decision: same-version
  - root: "event:workspace-team/configure"
    previous: "2026-12-05-member-capabilities"
    after: "f0f28e3ef3f9b36522c7058620a530e5e1d4703c9a3b8375b4305c2528dd67b6"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

没有上下文预算的既有日志保持原意并可继续读取。含预算的根和子Session在首条预算数据前写入context-budget/required。缺少该必读事件的旧读取器会拒绝，不能忽略可选预算字段；理解预算的读取器保留待生效选择、有效请求上下文及冷恢复成员选择。删除或清除预算后，必读标记仍留在日志中。Session写入版本不变。

<a id="verification"></a>
## 验证

Core负责范围75个聚焦测试文件，1822项通过、1项既有跳过，覆盖agent、agent-loop、session、llm和compaction-basic。消费者负责范围12个聚焦测试文件431项通过，覆盖subagent、team-workspace、session-controller和模型选择UI。pnpm exec vitest run packages/session/session-format-v3-to-v4/tests/validation.spec.ts packages/session/session-persistence-jsonl/tests/current-event-admission.spec.ts：14项通过，包含旧事件词汇读取器拒绝及无预算准入不变。

<a id="dev-note"></a>
## 开发备注

无。
