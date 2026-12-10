---
kind: upgrade-guide
description: "Sessions with company settings, workflows or scoped deliverable reviews require updated readers."
---

# Upgrade readers for company Sessions

English | [中文](guide.zh.md)

## Change

Version 0.2.3-alpha.4 reads team rosters and the existing review formats. Company Sessions can also store organization and management settings, scoped reviews and accepted process attempts. Readers from 0.2.3-alpha.4 refuse Sessions with any of the new required events. The updated reader retains saved reviews and decisions. See the [organization and review record](../../../persistence-changes/2026-12-07-company-organization-reviews.md) and the [management and process record](../../../persistence-changes/2026-12-07-company-management-process.md) for the event names and compatibility rules.

Optional company and department author settings resolve into the existing roster and resource snapshots when adopted. They introduce no additional Session event or format version. Successful member settlement, coordinator turn completion and root resume reconcile eligible running activities; user confirmation and returned workflows still require the user's decision.

Workflow settlement adds the required `workspace-team/process-prepared` event. The target decision reaches durable storage before the visible progress event is published. Readers that do not recognize it refuse the Session. See the [prepared progress record](../../../persistence-changes/2026-12-09-workflow-prepared-progress.md). A failed first checkpoint leaves the displayed workflow unchanged; a saved decision whose publication is interrupted is rechecked on resume.

## Migration

1. Upgrade every DSH Host and Session reader that opens the shared storage before adding company settings or using the new review and workflow formats. Existing rosters and reviews need no manual conversion.
2. In Team management, set the general manager and assign enabled heads to any departments that will receive new work. A new work Session uses the saved defaults. Existing work keeps its accepted settings. Continue any pending review in its original Session at the displayed revision.
3. In a new Session, open Team and confirm the roster and department heads. Select a saved template or ask the general manager to propose a workflow. Check the version and tasks that require result confirmation before starting it. When a task reaches that point, check its evidence and confirm or return it in the main conversation. Imported standalone approval activities still require a human decision.
4. Before adopting company or department defaults, inspect the employee's effective instructions and resources. Personal entries override same-name department resources, including disabled entries. Select exact saved workflow versions for departments; remove their references before editing a referenced template. Existing member conversations keep their accepted snapshots.
