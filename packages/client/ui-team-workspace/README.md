---
description: "Configure role-based Agent teams and inspect collaboration in Web conversations."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-team-workspace

English | [中文](README.zh.md)

## Summary

Set up default agents with independent models, skills and MCP services from Team management in the left navigation, and follow collaboration in a root conversation’s Team view.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open **Team management** in the left navigation to manage the global roster in its own main panel. Member cards show the role, enabled state, model and private skill and MCP counts. The read-only **Boss** card identifies the main conversation as the coordinator.

Choose **Add member** or a card's edit action to open the member dialog. **Basics** contains the name, free-text role, optional description, enabled state and independent model. The identifier is read-only. Enter instructions under **Prompt**, and manage skills and MCP services under **Resources**. Turn off **Agent enabled** to retain a member without assigning work to it.

In **Basics**, select **Thinking effort** and **Context window** from dropdowns. Effort choices come from the exact provider/model capabilities; context choices must fit the model capacity and its default output reservation. The default choice follows the member model. Switching models retains an explicit budget; an incompatible value displays an error and must be changed or cleared before saving. Missing metadata prevents adding explicit budgets; existing unusual values remain visible and can be cleared.

Turn on **Use the team in new conversations** to apply the saved roster to new root conversations. In a reused empty root conversation with no configured team, choose **Use global agents** to copy the enabled roster. Existing conversations keep their saved members when you change the global roster.

If the model catalog is empty, configure a model in Settings before saving a new member. Members may share a role. Open **Team** in a root conversation to see the roster saved for that conversation.

Choose **Import skill ZIP** to add a skill. Each entry shows its description and file count, with controls to enable, replace or remove it. The ZIP must contain one `SKILL.md`; the [team service](../../team/team-workspace/README.md#member-resources) defines the archive layout and aggregate limits. An invalid import displays an error and preserves the current draft.

Choose **Add MCP service** and select HTTP or standard input/output. HTTP accepts a service URL, JSON headers and an optional write-only **HTTP API key**. STDIO accepts a command, a JSON argument array, JSON environment variables and a working directory. Set the timeout in milliseconds and enable each service independently. For secret headers or environment values, use `${credential:REFERENCE}` from Credentials settings. An entered HTTP key is saved to Credentials when you save the member; the roster stores its reference. Leave the key field blank to preserve existing authorization, or select **Remove existing authorization** to remove the header.

Resource edits remain in the member draft until **Save member** succeeds. Canceling the member edit discards those draft changes. Shared capabilities remain available alongside the member's additions.

Follow member communication in the main **Chat**. Real member messages appear as flat, chronological Markdown rows after the corresponding root turn and before later root inputs, sharing the main transcript's scrollport. Each row identifies the member's role and any recipient; shared roles include the member's name. Expand **Message source** to open the originating conversation. Load earlier collaboration records above the first loaded turn's dialogue. The **Team** view retains its participant filter, assignments, shared tasks and separate activity window. Activity excerpts are limited to 2,048 characters and follow approximately every two seconds. Private member conversations retain independent model contexts.

Review each staged package in Chat or Team against its displayed revision. **Architecture review** shows the product, project and technical diagrams with their titles and authors. **Prototype review** shows the complete HTML prototype; **Expand preview** opens any artifact in a large view. Diagrams remain static. Prototype interaction requires the accepted Coding Tools preference; a disabled preference keeps it static and displays that state. Approved architecture and prototype packages remain available in expandable sections during later reviews. **Final acceptance** displays the product, project and architecture passing reports, their reviewers and the delivery round. Stage-specific confirmation and return actions submit the exact displayed workspace and review revisions; returning a package requires feedback. Complete artifacts and reports are independent of activity excerpts.

Enter the goal in the root conversation. Confirm architecture, then the prototype, then final delivery, or return the current package with feedback. Conversations using the original requirements review retain its confirmation controls. Inspect shared tasks and filter the Team activity feed by participant. Open a member or an activity source in the right sidebar to inspect its conversation. A continuable member conversation accepts follow-up instructions and provides its own model selector and Stop action. **Stop team** interrupts current coordinator and member work.

Review cards remain readable without decision controls when the team is disabled or its projection reports a failure. After staged delivery begins, a historical requirements card also remains read-only.

An unresolved assignment shows a warning icon next to its member. Inspect the shared task and the member’s conversation, then choose **Release assignment** and confirm. The coordinator can issue a separate assignment after release.

<a id="understand-the-implementation"></a>
## Understand the implementation

The Client reads the roster and reviews from the Session’s `teamWorkspace` projection. Copying the profile roster, deciding a review and releasing an assignment carry the revision the user saw. Capability forms share the Host's validation; HTTP keys remain separate from the roster draft and use the Credentials remote before the roster update. The [task board](../ui-agent-team/README.md), [configured model catalog](../ui-model-selection/README.md), and [conversation sidebar](../ui-subagent/README.md) supply their existing controls and data.

The feed reads bounded history from [the team service](../../team/team-workspace/README.md) through one reader owned by the root Session binding. Chat and Team share loaded pages, event offsets and cancellation; hidden views stop reads, and returning resumes from the last checkpoint. Chat's turn extensions select messages by the interval between consecutive loaded root turn starts. Each entry retains its durable source Session and event sequence. Full artifact previews use the document preview owner's inline HTML factory; this UI acquires no related-file reader or frame access to the application.

<a id="model-experience"></a>
## Model Experience

### Requirements review decisions

#### What the model sees

The Client sends the displayed revision, decision, and optional feedback through `teamWorkspace/decideReview`. The [team service](../../team/team-workspace/README.md) publishes an accepted decision as a coordinator follow-up.

#### Token effect

An accepted decision contributes a new follow-up message to the coordinator, including the feedback when provided.

#### KV Cache effect

The follow-up appends to the conversation after the existing request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- A member’s conversation becomes available when its first assignment starts. Use that conversation to change its model.
- Chat positions activity within loaded root turns. Load earlier root history to reveal older activity in its corresponding turn, or inspect it in Team or the source conversation.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The recovery confirmation captures the originating request ID and workspace revision even while a newer projection is visible. Reopen the confirmation after checking a revised assignment.

</details>
