---
kind: upgrade-guide
description: "运行中或已退回的 BPMN 流程使用节点确认；全局评审须显式声明范围变更。"
---

# 已接受的 BPMN 流程使用节点确认

[English](guide.md) | 中文

## 变更

`requestReview` 和 `team_workspace_request_review` 的调用方原本可在已接受的 BPMN 流程中提交普通全局评审。更新后的服务在流程为 `running` 或 `returned` 时，以 `TEAM_WORKSPACE_WORKFLOW_NODE_REVIEW_REQUIRED` 拒绝此类请求，且不保存评审。普通检查点使用真实完成的任务、已记录的证据和用户的节点决定。没有流程，或流程为 `proposed`、`completed` 时，仍可使用普通全局评审。

确实更改已接受的范围或计划时，必须引用当前运行中或已退回的实例和尝试次数，并提供非空的 `scope.reason`。变更声明仅属于请求；已保存的评审、决定与回放继续沿用现有格式。已退回的流程仍保持退回状态。升级或通用需求/PRD 审批不会重建任务完成记录、确认节点或恢复工作。

## 迁移

1. 通过 `getState` 或 `team_workspace_read` 读取当前工作区状态。继续前先检查流程状态、实例 ID、尝试次数、派单和证据。
2. 普通检查点须先完成真实派发的任务，再调用 `advanceWorkflow` 或 `team_workspace_advance_workflow`。请用户检查已记录的证据，并通过 `decideNode` 确认或退回就绪节点。核对依赖工作由节点决定放行，而非由全局评审放行。
3. 确实更改范围或计划时，向 `requestReview` 传入 `workflowChange: { instanceId, attempt }`，或向 `team_workspace_request_review` 传入 `workflow_change: { instance_id, attempt }`。复制当前引用并提供 `scope.reason`。引用陈旧时重新读取；不要把普通检查点改称范围变更。运行中或已退回流程以外的评审省略该声明。
4. 对已退回的流程，保留已保存的历史，检查受影响的工作，并使其派单结束。处理待审批的评审后，由用户通过 `startWorkflow` 显式恢复所显示的流程。已有评审批准不能补充缺失的节点证据。后续工作遵循[流程规则](../../../../packages/team/team-workspace/README.zh.md#company-workflows)。
