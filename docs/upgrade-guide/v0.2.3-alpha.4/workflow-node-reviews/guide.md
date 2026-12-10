---
kind: upgrade-guide
description: "Running or returned BPMN workflows require node confirmations; global reviews require an explicit scope-change declaration."
---

# Use node confirmations for accepted BPMN workflows

English | [中文](guide.zh.md)

## Change

Callers of `requestReview` and `team_workspace_request_review` could submit ordinary global reviews during accepted BPMN workflows. The updated service rejects these requests while the process is `running` or `returned`, with `TEAM_WORKSPACE_WORKFLOW_NODE_REVIEW_REQUIRED`, and saves no review. Ordinary checkpoints use actual completed tasks, recorded evidence and the user's node decision. Work without a workflow, or with a `proposed` or `completed` workflow, retains ordinary global reviews.

A real change to accepted scope or plan requires the current running or returned instance and attempt, plus a nonempty `scope.reason`. The change declaration belongs only to the request; saved reviews, decisions and replay retain their existing formats. An already returned process remains returned. An upgrade or general requirements/PRD approval does not reconstruct task completion, confirm nodes or resume work.

## Migration

1. Read the current workspace state with `getState` or `team_workspace_read`. Check the process status, instance ID, attempt, assignments and evidence before continuing.
2. For ordinary checkpoints, complete the actual assigned tasks and call `advanceWorkflow` or `team_workspace_advance_workflow`. Ask the user to inspect the recorded evidence and confirm or return the ready node through `decideNode`. Confirm that the node decision, rather than a global review, releases dependent work.
3. For a real scope or plan change, pass `workflowChange: { instanceId, attempt }` to `requestReview`, or `workflow_change: { instance_id, attempt }` to `team_workspace_request_review`. Copy the current reference and provide `scope.reason`. Refresh stale references; do not relabel an ordinary checkpoint as a scope change. Omit the declaration outside a running or returned workflow.
4. For an existing returned process, preserve the saved history, inspect affected work and settle its assignments. Resolve any pending review, then let the user explicitly resume the displayed process through `startWorkflow`. Existing review approvals supply no missing node evidence. Follow the [workflow rules](../../../../packages/team/team-workspace/README.md#company-workflows) for subsequent work.
