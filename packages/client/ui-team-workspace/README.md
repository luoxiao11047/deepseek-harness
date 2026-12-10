---
description: "Configure role-based Agent teams and inspect collaboration in Web conversations."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-team-workspace

English | [中文](README.zh.md)

## Summary

Configure the general manager, departments and employees from Team management in the left navigation. Build BPMN templates, then review workflow results in the root conversation.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open **Team management** in the left navigation. **Agents** displays the **General manager** form directly. Edit the name, management instructions and avatar, then choose **Save general manager**; **Cancel** discards the draft. The manager uses the main conversation's model. **Departments** groups employee cards beneath their department and identifies its lead. Cards show the role, enabled state, model and private resource counts. Set department names and responsibilities and choose an enabled employee of that department as lead. Unassigned employees remain visible in **Unassigned**. Move or unassign all members, including disabled members, before deleting a department.

Choose **Add member** within a department or a card's edit action to open the member dialog. **Basics** contains the name, free-text role, optional department and description, enabled state and independent model. The identifier is read-only. Enter instructions under **Prompt**, and manage skills and MCP services under **Resources**. Turn off **Agent enabled** to retain a member without assigning work to it.

Click the centered circular avatar in the manager or employee editor to upload or change its image, then save the settings. The conversation shows the avatar next to assistant messages from the matching company identity. Missing images use an icon or initials. The owner's messages use their own identity.

In **Basics**, select **Thinking effort** and **Context window** from dropdowns. Effort choices come from the exact provider/model capabilities; context choices must fit the model capacity and its default output reservation. The default choice follows the member model. Switching models retains an explicit budget; an incompatible value displays an error and must be changed or cleared before saving. Missing metadata prevents adding explicit budgets; existing unusual values remain visible and can be cleared.

Turn on **Use the team in new conversations** to apply the saved organization to new root conversations. In a reused empty root conversation with no configured team, choose **Use global agents** to copy the enabled roster and departments. Existing conversations keep their saved organization when you change the global settings.

In **Agents**, edit **Company policy** for common working instructions and knowledge guidance. In a department's editor, use **Guidance** for professional instructions, knowledge references, acceptance criteria and exact saved workflow versions; use **Resources** for its skills and MCP connections. These resources apply to that department's employees, while the manager continues to use the main conversation's model and shared plugins. Remove a department's workflow reference before editing that template's version, or duplicate the template and select the new version explicitly.

The employee dialog previews the effective instructions and resources alongside their company, department or personal sources. Personal resources replace same-name department entries; a disabled personal entry stays disabled. Edit personal settings in the employee form rather than copying the combined preview into the prompt. Saving company or department defaults affects new work or an explicit application of global settings, while existing member conversations retain their accepted configuration. See the [composition rules](../../team/team-workspace/README.md#profile-defaults).

Open **Case library** to browse industry and business-function examples, including retail, restaurants, manufacturing, logistics, professional services, education, finance, HR, customer support, marketing and software delivery. Each example contains editable departments, employees and two workflow drafts: a direct small task and a complete delivery. Select the departments, employees and workflows to add, review the responsibilities and instructions, and choose a configured model for each selected employee. A bulk model choice applies only to selected new employees. Skills and MCP connections remain available through the employee resource editor after saving; examples do not copy private resources or install plugins.

Preview the added organization and workflows, then choose **Save to company**. Saving validates every selected BPMN document and adds the selected objects in one settings update. Cancel before saving discards the draft without changing the company. Missing models or department leads, incomplete workflow references, name conflicts, limits and changed settings prevent saving while retaining the draft. Choose **Configure models** for an empty model directory. After a settings conflict, return to the draft and preview again to check the current version. An unconfirmed save retains the draft; the page recognizes added object IDs when they appear in the saved company and prevents a duplicate save. Existing employees, departments, models, resources and templates remain unchanged. Saving an example does not enable the team, start a business task or change an existing conversation; use the saved organization in a new conversation and start its workflow separately.

If the model catalog is empty, configure a model in Settings before saving a new member. Members may share a role. Open **Team** in a root conversation to see the roster saved for that conversation.

Choose **Import skill ZIP** to add a skill. Each entry shows its description and file count, with controls to enable, replace or remove it. The ZIP must contain one `SKILL.md`; the [team service](../../team/team-workspace/README.md#member-resources) defines the archive layout and aggregate limits. An invalid import displays an error and preserves the current draft.

Choose **Add MCP service** and select HTTP or standard input/output. HTTP accepts a service URL, JSON headers and an optional write-only **HTTP API key**. STDIO accepts a command, a JSON argument array, JSON environment variables and a working directory. Set the timeout in milliseconds and enable each service independently. For secret headers or environment values, use `${credential:REFERENCE}` from Credentials settings. An entered HTTP key is saved to Credentials when you save the member; the roster stores its reference. Leave the key field blank to preserve existing authorization, or select **Remove existing authorization** to remove the header.

Resource edits remain in the member draft until **Save member** succeeds. Canceling the member edit discards those draft changes. Shared capabilities remain available alongside the member's additions.

Follow member communication in the main **Chat**. Real member messages appear as flat Markdown rows between visible root messages according to message time, including within one root turn, sharing the main transcript's scrollport. Each row identifies the member's role and any recipient; shared roles include the member's name. Expand **Message source** to open the originating conversation. Load earlier collaboration records above the earliest dialogue segment. The **Team** view retains its participant filter, assignments, shared tasks and separate activity window. Activity excerpts are limited to 2,048 characters and follow approximately every two seconds. Private member conversations retain independent model contexts.

Review a pending package against its displayed revision in Chat or Team. Confirmed or returned packages remain available through **Open workflow progress** in the conversation header's right sidebar, without following later messages as full cards. A scoped review displays the scope label, reason and each artifact's title and author. **Expand preview** opens the complete artifact in a large view. Generic deliverables and diagrams use static previews. **Prototype review** shows the complete HTML prototype. Prototype interaction requires the accepted Coding Tools preference. When disabled, the card keeps the prototype static and displays that state. Approved architecture and prototype packages remain available in the sidebar during later reviews. **Final acceptance** displays the passing reports, their reviewers and the delivery round. Confirm or return submits the displayed workspace and review revisions. Returning a package requires feedback.

Enter the goal in the root conversation and decide the current proposal. Review cards for new software work use readable labels for the requirements, UX/UI or technical phase. Sessions that already adopted staged software delivery continue to show architecture, prototype and final acceptance in order. Inspect shared tasks and filter the Team activity feed by participant. Open a member or an activity source in the right sidebar to inspect its conversation. A continuable member conversation accepts follow-up instructions and provides its own model selector and Stop action. **Stop team** interrupts current coordinator and member work.

In **Workflows**, create or import a BPMN template. Use the top toolbar and left palette to arrange activities on the grid. In the properties panel, set departments, deliverables, completion criteria and any required result confirmation. Copy a template to edit it independently, or export its BPMN file. In the root conversation, select a **Workflow template** and choose **Propose template**, or ask the general manager to propose a workflow. Review or edit the pending plan in Chat, then choose **Start workflow**. After starting, the right sidebar shows the workflow as steps and keeps each activity's details available; open it again through **Open workflow progress** in the conversation header. Tasks configured for confirmation still present the evidence and decision controls in the main conversation. Confirm the result or return it for rework. Use **Confirm and resume** in the sidebar to start a returned attempt.

Review cards remain readable without decision controls when the team is disabled or its projection reports a failure. After staged delivery begins, a historical requirements card also remains read-only.

An unresolved assignment shows a warning icon next to its member. Inspect the shared task and the member’s conversation, then choose **Release assignment** and confirm. The coordinator can issue a separate assignment after release.

For a returned workflow, choose **Review workflow recovery** in Team or the workflow sidebar. Inspect each unfinished assignment and confirm **Retire task** individually after its member stops; dependent tasks can prevent retirement. Parent and child assignments require separate handling. History and existing evidence remain, and retired tasks are not completed. Change individual member models, or explicitly select members before applying the general manager's model. Each member retains its own context budget and the global defaults remain unchanged. A successful selection does not establish available credits. After handling old assignments, choose **Confirm and resume** yourself.

Team and the workflow sidebar list unfinished assignments from the current workflow's visible task board and disable **Confirm and resume** while that list is nonempty. Changing models does not settle assignments. Settling those tasks removes this local block; resumption still requires your click, and the server rechecks all assignments and member activity.

An unconfirmed save blocks recovery writes and workflow decisions across Team and the sidebar. The notice and **Recheck current state** remain visible in the dialog footer while its contents scroll. Rechecking reads the affected root and member projections without repeating the write; actions remain blocked until those values are available in the bound source Session. This inspection does not retry persistence or confirm that the model can run.

Complete, settled HTML documents in company conversations and review text display as pages. Choose **View source** for the original code or **Expand preview** for a larger view. Interactive prototypes use the existing isolated HTML viewer and its accepted **Show coding view** preference under **Settings → General → Chat experience**; otherwise the viewer displays static content and explains the setting. Partial documents and HTML snippets remain code. This also applies when opening a recorded employee conversation from the company roster.

<a id="understand-the-implementation"></a>
## Understand the implementation

The Client reads the roster and reviews from the Session’s `teamWorkspace` projection. Copying the profile roster, deciding a review and releasing an assignment carry the revision the user saw. Capability forms share the Host's validation; HTTP keys remain separate from the roster draft and use the Credentials remote before the roster update. The [task board](../ui-agent-team/README.md), [configured model catalog](../ui-model-selection/README.md), and [conversation sidebar](../ui-subagent/README.md) supply their existing controls and data.

The feed reads bounded history from [the team service](../../team/team-workspace/README.md) through one reader owned by the root Session binding. Chat and Team share loaded pages, event offsets and cancellation; hidden views stop reads, and returning resumes from the last checkpoint. [Chat's interval slot](../ui-chat/README.md#reference-previews) selects collaboration messages between visible root content message times and keeps them outside folded process groups. Each entry retains its durable source Session and event sequence. Full artifact previews use the document preview owner's inline HTML factory; this UI acquires no related-file reader or frame access to the application.

<a id="model-experience"></a>
## Model Experience

### Company example presets

#### What the model sees

An example becomes model-visible through the existing recorded organization and employee setup when the saved company is applied to a conversation. Employees receive their selected instructions and assigned work. Browsing or editing an unsaved example sends no model request.

#### Token effect

Only the selected organization and employee instructions enter their existing setup paths. The example library is not appended to every model request.

#### KV Cache effect

Global example saves do not rewrite existing conversation prefixes. New conversations assemble their own saved company configuration.

### Requirements review decisions

#### What the model sees

The Client sends the displayed revision, decision, and optional feedback through `teamWorkspace/decideReview`. The [team service](../../team/team-workspace/README.md) publishes an accepted decision as a coordinator follow-up.

#### Token effect

An accepted decision contributes a new follow-up message to the coordinator, including the feedback when provided.

#### KV Cache effect

The follow-up appends to the conversation after the existing request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- A member's conversation becomes available when its first assignment starts. Change its model there or through a returned workflow's recovery dialog.
- Chat shows loaded collaboration records even when their surrounding root messages are not loaded. Load earlier collaboration records for older activity and earlier root history for its root context, or inspect Team or the source conversation.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The recovery confirmation captures the originating request ID and workspace revision even while a newer projection is visible. Reopen the confirmation after checking a revised assignment.

</details>
