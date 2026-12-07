---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-05-member-capabilities

[English](2026-12-05-member-capabilities.md) | 中文

## 概述

新增可选的成员描述、启用状态和专属技能/MCP定义，并为新配置和成员会话记录必读的资源确认事件。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-05-member-capabilities
baseline: false
changes:
  - root: "event:workspace-team/capabilities"
    previous: null
    after: "e26d4d1161deed50660a135188527d7494956124da9379471a9369e21bf398f5"
    decision: same-version
  - root: "event:workspace-team/configure"
    previous: "2026-12-05-role-team-workspace"
    after: "7d3acbd2d1d39cf5ee5eda59f5c90b0ab3c574df7600bb7e0fa481aca23eee9c"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

不含新增字段的旧成员配置仍然有效，继续继承公共能力。使用新增字段的配置及成员首次请求前写入必读的workspace-team/capabilities判别事件，旧Session读取器因此拒绝不支持的资源语义。当前读取器从配置档存储恢复成员已接受的快照，与会话标记比较，缺失或不一致时中止。新增可选字段不改变已接受的会话，凭据解析后的值不会写入日志。

<a id="verification"></a>
## 验证

执行pnpm exec vitest run packages/team/team-workspace/tests/workspace.spec.ts packages/team/team-workspace/tests/recovery.spec.ts packages/team/tool-team-workspace/tests/workspace-tools.spec.ts：30项通过，覆盖技能/MCP隔离、首次请求前装配、凭据引用、冷恢复、初始化失败及首次标记持久化期间卸载。定向message-projections检查中的Core Session必读事件拒绝测试通过。

<a id="dev-note"></a>
## 开发备注

无。
