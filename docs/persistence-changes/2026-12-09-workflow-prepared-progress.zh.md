---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-09-workflow-prepared-progress

[English](2026-12-09-workflow-prepared-progress.md) | 中文

## 概述

新增必需的 workspace-team/process-prepared 记录，在公开发布前保存可恢复的流程进度决定。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-09-workflow-prepared-progress
baseline: false
changes:
  - root: "event:workspace-team/process-prepared"
    previous: null
    after: "a0d0242db4e17b5d323bf55175e74537651b695d7305247677a9173cc1810170"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有名单、管理、评审和流程载荷保持不变，新读取程序可读取已有日志。新事件判别符为必需事件，不认识它的读取程序会拒绝会话，不会忽略决定检查点。团队投影使用状态版本 8，不兼容缓存从日志重建。公司与部门全局作者配置解析为已有名单及资源记录，不给组织载荷新增字段。Session 头版本保持不变。

<a id="verification"></a>
## 验证

团队服务与客户端所属测试共 8 个文件、230 项通过。真实服务用例覆盖首次检查点失败不显示完成、重试、只有待发布决定时重启、检查点后任务版本变化、最终通知失败、用户确认，以及完整重放和检查点后缀重放等价。登记已知事件目录前，新事件被拒绝；生成目录后，相同恢复用例通过。SDK 恢复场景通过已有 SDK profile 执行，不产生新模型轮次。

<a id="dev-note"></a>
## 开发备注

无。
