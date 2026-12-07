---
kind: upgrade-guide
description: "Older readers reject Sessions that contain the new required role-team records."
---

# Role-team Session readers

English | [中文](guide.zh.md)

## Change

Using a role team writes `workspace-team/configure`, `workspace-team/review` and `workspace-team/assignment` records. The Host writes the same configuration record whether the user configures a Session directly or a new root Session adopts the global roster before its first model request. Builds without these required event names refuse to read that Session. Sessions that never enable role teams remain readable with their existing semantics. The [persistence record](../../../persistence-changes/2026-12-05-role-team-workspace.md) documents compatibility and verification.

Member description, enable state or private resource configuration also writes the required `workspace-team/capabilities` record before the roster. Newly created member Sessions write that record before execution. Older builds that do not recognize it reject the Session instead of continuing without the configured member resources. Accepted resources also use the profile's `team_member_capabilities` storage domain; secret values remain in Credentials.

The first staged assignment or proposal records the required `workspace-team/delivery-workflow` event in the root Session. A reader that does not recognize this event refuses to open that Session. Adoption is permanent. Until adoption, existing approvals and assignments retain their recorded meaning. After adoption, architecture and prototype each require a new approval, and the user decides on final acceptance separately. The [staged delivery persistence record](../../../persistence-changes/2026-12-07-staged-team-delivery.md) identifies the affected records.

## Migration

1. Before starting staged work, update every DSH installation that opens the root Session to a build that includes `@deepseek-ai/dsh-team-workspace` and recognizes both `workspace-team/capabilities` and `workspace-team/delivery-workflow`. Use an updated reader to open Sessions that have already adopted staged delivery.
2. Keep the Session records intact. When moving or restoring Sessions, retain the profile's storage-domain data and referenced Credentials. No manual data conversion or deletion is required.
3. Open the root Session and its Team view. Confirm that the configured members, current requirements decision and task conversations are available before resuming work.
4. Open **Team management** in the left navigation to manage the default roster. If you enable it, start a new root conversation and confirm that its Team view shows those members. An existing Session keeps its saved roster.
5. For members with private skills or MCP services, confirm that their first assignment starts with the configured resources. Missing accepted storage or unavailable credentials blocks startup; restore that data before retrying.
6. To use [staged delivery](../../../../packages/team/team-workspace/README.md#requirements-and-assignments) in an existing team, start with architecture planning or submit the three architecture diagrams. Verify that the Team view shows the architecture revision awaiting approval before planning the prototype.
