# One Person Company organization and delivery design

English | [中文](2026-12-07-company-organization-design.zh.md)

## Summary

The company owner sets goals and decides plans and reviews. The general manager coordinates across departments, their heads delegate, and configured employees deliver the work. This design extends the [role team](2026-12-05-role-team-design.md) with organization settings, avatars and BPMN processes. Sessions already using [staged software delivery](2026-12-07-staged-team-delivery-design.md) retain their approval rules.

## Organization and work Sessions

Team management saves the manager, departments, employees and workflow templates in one profile revision. The Agents tab shows the manager. The Departments tab groups employees by department and shows the lead and unassigned employees. A department has a stable ID, a name and responsibilities. Choose its lead from its enabled employees before assigning department work. Employees have free-text roles and independent models, prompts and resources. Clear or transfer leadership before moving a lead out. Remove all department references, including those from disabled employees, before deleting a department.

The Host snapshots saved defaults into new standalone work Sessions or into a reused empty Session on request. The manager's prompt is editable. The manager assigns department goals to heads, who choose employees and delegate within the accepted parent task, approval and write scope. The root brokers delivery and records the actual caller and parent task. An explicit reassignment in the work Session revokes the former head's new delegation authority. Handover preserves accepted task identities and history. The shared task board holds goals, plans, decisions and deliverables. Member conversations, tool results and context budgets stay with their own Sessions.

### Identity in conversations

The manager and employees can upload or replace their avatars. Settings and accepted work keep the image reference. The attachment service validates and stores the image. The team service authorizes reads against the current profile or a recorded root Session. Chat resolves the picture by the actual speaker identity. Image bytes and avatar references stay outside model input.

## Reviews and deliverables

A general proposal can include a scope label, a reason and complete static HTML/SVG deliverables. Each artifact has an author from the roster, a title and a unique type in the proposal. The service validates data, authors, size, exact revisions and approval authority. Members and the user assess whether the evidence supports the decision. Software diagram categories and counts belong to the coordination guidance. Other domains choose evidence relevant to the work.

### Manual and manager-proposed processes

The owner authors workflows with a top toolbar, left palette, grid canvas and properties panel. Templates can be copied, imported or exported. The manager proposes a saved template or a generated graph. Both paths use the same editor and versioned runtime. The owner starts the exact proposed instance. A task can require confirmation of its work result in the main conversation. When the evidence is ready, the service records the supporting task revisions and waits for the owner. Imported approval nodes remain human-only. Conditional gateways compare recorded facts using equality. Parallel joins wait for every selected incoming branch. Unsupported elements or invalid paths fail validation before execution.

Task identities bind to the process instance, activity and attempt. Confirmation rechecks the evidence's task revisions. A return selects the current work activity or a completed predecessor, opens a fresh attempt and pauses the affected path. Prior tasks and decisions remain in the Session. The owner confirms resumption. Uncertain delivery requires inspection and explicit recovery before replacement. Already performed external operations remain in effect.

### Software workflow template

1. **Requirements review.** Gather product, development, QA and operations input from configured members. Reconcile the PRD, business scope, flows and acceptance criteria before user review.
2. **UX/UI design review.** Review interaction prototypes and high-fidelity designs, including navigation, key states and functionality.
3. **Technical review.** Review API contracts, data model and tables, dependencies and risks before parallel implementation. System-level work includes business, system, technical and data diagrams by this review. Complex work includes all six views, adding functional architecture and business flow. Local changes attach only diagrams that aid review and explain the selection.
4. **Development.** Implement agreed contracts in parallel, perform code review and run developer checks.
5. **QA.** Run smoke, functional, regression and automation checks as applicable. Record defects, verify repairs and present delivery evidence for the user's final decision.

The [coordination guidance](../../../packages/team/tool-team-workspace/README.md#model-experience) defines the content of each diagram. Diagrams use self-contained HTML with inline SVG, labels in the user's language and visible relationships. The template uses general reviews with readable phase labels.

## Persistence and approval authority

Required `workspace-team/management` and `workspace-team/process` events record management settings and the versioned process state. Older readers reject these events. Legacy roster, organization and review records retain their meanings. An adopted staged Session continues to require the approved architecture and prototype, current-round checks and final owner decision. General deliverables use static previews, including artifacts whose type name is `prototype`.

## Scope

This release covers one profile's organization, member coordination and human review. Financial systems, bulk business-data access, external publishing and payment are outside this release. Members can use their authorized tools and resources on assigned work. User authorization continues to govern external actions.
