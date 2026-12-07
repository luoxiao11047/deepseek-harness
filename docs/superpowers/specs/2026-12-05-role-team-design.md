# Role-based Agent collaboration design

English | [中文](2026-12-05-role-team-design.zh.md)

## Summary

This proposal adds manually configured Agent teams to the existing Web application. The user owns requirements and decisions. The main Agent coordinates assignments, dependencies, communication and progress. Every member has an arbitrary role and an independently selected model. The user can inspect actual discussions and execution throughout the work.

## Contents

- [Team configuration](#team-configuration)
- [Work and confirmation](#work-and-confirmation)
- [Visible collaboration](#visible-collaboration)
- [Runtime integration](#runtime-integration)
- [Acceptance](#acceptance)

<a id="team-configuration"></a>

## Team configuration

The current root Session represents one team and its coordinating Agent. Each member has a display name, a free-text role, responsibilities or instructions, and an initial model from the configured catalog. Members have stable individual identities. Several members may share the same role.

The coordinator uses the root Session's model selection. A member starts with its configured model and uses its own Session's current model for later assignments. An unavailable model produces a visible configuration error. Model changes follow the existing subagent selection semantics and leave historical execution attributed to the model that performed it.

Product manager, project manager, architect, frontend developer, backend developer and tester are examples of user-entered roles. Role names and responsibilities determine assignments through the coordinator's planning. The roster accepts other professions and teams with different combinations of roles.

The Session configuration operation can edit unstarted members. The user can inspect a started member, send that member an additional instruction and interrupt its current work. An active assignment retains its accepted instructions. The UI distinguishes configured members waiting for an assignment from Agents currently running.

### Profile defaults

The Agents section in Settings saves an optional roster in the current Web profile. The user adds members and enables the saved roster for new conversations. For a new member, the form preselects the Host's default model when it is available and allows an independent choice from the catalog. The roster starts disabled. The settings editor persists the Host `team-workspace` plugin's live `enabled` and `members` fields through the existing profile configuration.

Before the first model request of a new standalone root Session, the Host records the roster as that Session's own configuration through `workspace-team/configure`. Subagents, side conversations, forks, restored Sessions, clear operations and compaction do not apply the default. Existing Sessions keep their saved rosters when the profile changes.

The user can explicitly copy the global roster into a reused empty root conversation. The command saves a Session-local configuration through the existing roster operation. Member conversations, the task board and the collaboration feed continue to show the actual execution for that Session.

<a id="work-and-confirmation"></a>

## Work and confirmation

The user enters a goal in the main conversation. The coordinator assigns planning to appropriate configured members. For software delivery, the product manager provides requirements, acceptance criteria and prototype wireframes or page flows; the project manager provides the delivery solution and dependencies; the architect provides the technical plan. They exchange questions directly, and the coordinator collects their proposals for the user to confirm or return with comments. The user can also correct a misunderstanding through the main conversation or a member's conversation.

Approval authorizes the exact displayed requirements revision. Until the user confirms that revision, execution assignments remain blocked. A member or the coordinator can request confirmation and report its reasoning, while the user-authorized approval action records the decision. A newer proposal requires its own user decision.

After confirmation, the responsible planning members coordinate development and testing, while the coordinator creates and dispatches the dependent assignments. Other teams receive assignments appropriate to their configured responsibilities. The coordinator reports progress and outstanding questions to the user.

Developers and testers contact the project manager and architect to clarify questions. Unresolved decisions return through the coordinator to the user, with options and the affected work. A question remains visible with its sender, recipient and response. A proposed change to confirmed requirements returns for a new user decision before dependent work proceeds. These coordination and deliverable instructions guide the model; the existing service enforces approval of the exact execution revision.

The coordinator's team-mode operations cover assignment, messaging, tracking, aggregation and confirmation requests. Its tool admission enforces that operation set. Domain work is performed by the assigned members. The backend enforces approval authority and task dependencies at the operations that change their state.

The user can interrupt a member or stop the team's current work. Retrying an interrupted or failed assignment retains its history and avoids creating duplicate members or repeated accepted work. Concurrency follows the existing runtime capacity, with pending assignments visible while capacity is occupied.

<a id="visible-collaboration"></a>

## Visible collaboration

The existing conversation gains a Team view. Its main regions are the current stage and pending confirmation, configured members and their selected models, the shared task board, and a chronological collaboration feed. The feed identifies each message's sender and recipient, assignment and stage changes, execution start and completion, and failure or interruption.

Selecting a member opens its existing full conversation in the application's right sidebar. That conversation shows the member's streamed replies, tool invocations, commands and results, changed files and deliverables through the current renderers. The user can continue viewing the team feed while following the selected member's execution.

The feed reads each participant's actual persisted peer messages and task activity. It preserves sender, recipient and source identities throughout the conversations between members. The feed supports member filtering and links each entry to its originating Session. The UI loads older history in pages and maintains a continuous live view of new activity.

The main conversation accepts goals and corrections and shows a communication area with real member messages attributed by role. Confirmation cards in Chat and Team display the complete proposal and its revision, with explicit confirm and return actions. Waiting, running, failed, interrupted and completed states remain distinguishable. Long names and role descriptions, narrow layouts, keyboard navigation and light and dark themes follow the existing UI primitives.

<a id="runtime-integration"></a>

## Runtime integration

An independent collaboration service owns member configuration, requirements revisions and human decisions. It registers through Cordis and exposes user-authorized Remote operations for member configuration and decisions. Model tools expose coordination operations and resolve member identities against the configured roster.

The service reuses `ctx.subagents.startActivation`, `sendMessage`, discovery, user interruption and per-child model selection. Members use continuable subagent Sessions, and the existing Agent Teams task service supplies task ownership, revisions and dependency checks. Existing runtime providers perform the model calls and tool execution.

The service records its durable state through Session events and a registered Session projection. It preserves the existing subagent and task records. Restart restores member identities, proposal revisions, decisions and task status. A waiting user decision remains pending after restart, and restored work retains its accepted assignment identity.

A Host-owned history and live-feed adapter aggregates the team's real Session records. Source Session identity and sequence remain attached to every entry. Cross-Session display order uses timestamps and stable tie-breaking while preserving sender and recipient relationships. Components receive this data through the framework's model and projection channels.

A Client plugin registers the Team view and member controls through existing slots. Model selection uses the model-selection owner's supported service or reusable factory. Member execution uses the existing subagent conversation resource. New capabilities include owning documentation, persistence acknowledgement where required, focused tests and recorded product-visible cases.

<a id="acceptance"></a>

## Acceptance

- Manually configure arbitrary roles, duplicate roles with distinct members, and independently selected models before execution.
- Save and reload global members from Settings, verify automatic configuration before the first model request of a new root Session, and verify explicit copying into a reused empty conversation. Changing the global roster must leave existing Session rosters intact.
- Submit a goal, observe real member discussion, and confirm or return a versioned requirements proposal as the user.
- Enforce the confirmation requirement through direct service and tool calls, including stale, repeated and concurrent decisions.
- Observe dependent assignments, member-to-member questions, streamed replies, tool results and delivered files in the UI.
- Exercise different member models in one team and surface configuration errors for the selected unavailable model.
- Interrupt and retry work, reload the browser, and restart the Host while retaining history, pending approval and accepted assignment identities.
- Verify the actual assembled UI, focused runtime tests, a Loader composition, keyless recorded collaboration, strict types, lint and production artifacts.
