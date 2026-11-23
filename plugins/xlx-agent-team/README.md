---
description: "Install and configure a reusable agent roster for automatic delegation in DeepSeek Harness Web. Includes source builds and server package installation."
kind: "package-bundle"
---

# dsh-xlx-agent-team

English | [中文](README.zh.md)

## Summary

This local plugin adds an editable agent team to the Web Plugins page. Each member has a name, stable id, role instructions, enabled state and optional model selection. The lead delegates suitable tasks and receives results through the built-in subagent runtime. Member settings belong to the profile and use its existing configuration permissions.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations](#known-limitations)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

### Run from a source checkout

On a new machine, copy the checkout with its `plugins/` directories. Use Node 24.9 or newer. Build DSH and the team bundle from the repository root.

```sh
pnpm install
pnpm run build
pnpm --dir plugins/xlx-agent-team install --ignore-workspace --config.auto-install-peers=false --frozen-lockfile
pnpm exec tsdown --cwd plugins/xlx-agent-team --config-loader native
```

Configure the authorization plugin through the Web profile or `DSH_XLX_AUTH_CONFIG`. Set `DSH_XLX_BOOTSTRAP_PASSWORD` when creating an empty authorization database. Run `pnpm dsh web` to install the local bundles into the Web profile and start the server.

Refresh the Web page and open **Agent team** in the left sidebar to add members. The same editor is also available under **Plugins → Agent team**. Saving persists the roster. A member id starts with a lower-case letter, contains at most 32 letters, digits or hyphens, and cannot be `lead`. Ids cannot be edited after creation. Select **Inherit the lead model** or a model from the configured providers. If another page changes the settings, reopen the editor before saving again.

Open **Skills/MCP** in the sidebar and switch between the **Skills** and **MCP** tabs to see shared resources and resources bound to team members. Add shared MCP servers through the profile's MCP manager and import shared skills as ZIP files. Enabled shared resources are available to the lead and to members whose presets load those capabilities. Manage a private binding from the member editor. Use private bindings for credentials, write access and specialist workflows that only one role needs.

Use the switch or delete button in either list to disable or remove a configured shared resource or a member binding. Changes to a member binding apply to new delegations. Other plugins manage the resources they supply.

### Member capabilities

Open a member's editor to configure **Private MCP**, **Private skills**, and **Databases**. All three tabs show lists with status switches and edit/remove actions; **Add** or **Edit** opens a separate form. **Confirm** stages the change in the list; **Save** in the member editor persists it. Cancelling a form discards its changes. Each member owns separate additions; they are not registered on the lead or other members. The normal tools and shared skills provided by the inherited agent preset remain available.

- **MCP:** Select STDIO and paste a single-server `mcpServers` JSON object, or select Streamable HTTP and enter the endpoint and an optional API key. HTTP sends `Authorization: Bearer` with the key stored in DSH Credentials. Leave the field blank when editing to retain existing authorization, or select the option to remove it. STDIO requires `command` and accepts `args`, `env`, and `cwd`. The server key is the namespace. Use `${credential:REFERENCE_NAME}` for STDIO secrets and install any required executable on the server. Set the timeout for either protocol. The server must connect before the member starts.
- **Skills:** upload one ZIP containing a single `SKILL.md` and its relative scripts and resources. YAML frontmatter must contain `name` and `description`; names use the same lowercase identifier format as members. Upload a replacement ZIP to edit the files. Existing skills remain usable. Imports do not run scripts. Limits are 1 MiB of skill files per member and 128 files per skill. Skill names must be unique within a member.
- **Databases:** configure MySQL host, port, database, read-only username, password credential reference, TLS, row limit and timeout. Save the member and reopen the connection to browse **Approved tables**. Search by table name or scroll down to load more results. Select a table, then check up to 200 columns. The owner-only picker reads metadata through the saved connection. Each table needs an explicit column list. An empty list of tables allows connection tests only. In **SQL examples**, add or edit one example at a time. Enter a question, a SELECT statement with `?` placeholders, positional parameter descriptions, and any business definitions or units. Confirm the connection and save the member to apply the list changes.

Ask the assigned member to call `team_database` with `catalog`, `test`, or `schema` to inspect its own connections. Queries require an `explain` call with the same SQL and JSON parameter values before `query`; review cost and indexes before proceeding. The tool uses prepared statements, a read-only transaction, MySQL execution time limits, and at most 1,000 result rows. Every column in the projection, filters, joins, groups, and sorting must be approved. Qualify columns in joins and use explicit `ON`; use approved columns or expressions in sorting. `COUNT(*)` is supported. The tool rejects `SELECT *`, writes, subqueries, CTEs, UNION, and functions outside its read-only list. Schema inspection returns only approved columns and indexes composed entirely of those columns. A result at the configured cap may be truncated. MySQL 5.7+ is required; MariaDB and other database engines are not supported.

For each business table, select its **Store ID column** from the approved columns. Its values must match the business IDs in the XLX Auth store directory. The teammate uses `stores` to list the session owner's effective grants and supplies the selected string IDs to both `explain` and `query`. The host filters every source table before joins and aggregation. Reads require a session owned by an enabled XLX account and a grant for every requested store. A session without an account association, a table without a mapped store column, or a revoked store grant stops the read. Existing child sessions retain their saved table settings. Start a new delegation after adding a mapping.

For example, approve `orders` only after verifying its actual columns, then configure a question such as “Total paid amount during a business-date range” with `SELECT SUM(paid_amount) AS total_amount FROM orders WHERE business_time >= ? AND business_time < ?`. Describe both date parameters and the stored amount unit; this is a template, not a claim about your database schema. Connection tests and query errors appear in the member's tool results; the editor does not connect to a database while saving.

For requests from the [XLX Auth store tool](../xlx-auth/oauth-mcp.js), each child retains the selected stores for that request. Its database tool rechecks the account's role and store grants, and rejects store IDs outside that selection. Routed children can load their own enabled skills and use their approved database tool and directory data.

When a store assistant has a dedicated 快递100 binding and the approved order columns, it can list orders across all selected stores using `team_store_tracking`. The default range is today and the preceding 14 days in Beijing time. The order list uses creation time and returns a continuation cursor for the remaining pages. Each verified waybill includes all available tracking events in chronological order. An exact waybill returns the same history for one shipment. Order payment status does not affect tracking eligibility.

### Server installation

Build the plugin locally with the commands above, then create the distributable archive:

```sh
pnpm --dir plugins/xlx-agent-team pack
```

Copy `plugins/xlx-agent-team/dsh-xlx-agent-team-0.1.0.tgz` to the server. In the directory containing that archive, use the server's DSH installation and the profile that serves its Web application:

```sh
dsh plugin --profile web add ./dsh-xlx-agent-team-0.1.0.tgz
```

The archive contains the compiled Host and browser code, patch and translations. The server needs the same DSH version and a Web profile with the built-in subagent, spawn provider, team and model services. Credentials remain in the server's existing model-provider configuration. The archive does not contain local member settings or credentials.

The profile also needs the built-in storage-domain, skills and credential services. Dependency installation needs access to the configured package registry. Install any configured local MCP executables on the server and configure credential references there.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

[cordis.patch.yml](cordis.patch.yml) inserts the `xlx-agent-team` entry. Its `enabled` and `members` settings are live configuration references. `members` is a dictionary keyed by member id; each value contains `name`, `instructions`, `enabled`, `provider` and `model`. Empty provider and model strings select inheritance; an explicit route requires both values.

[src/index.ts](src/index.ts) registers discovery, delegation and lead guidance through Cordis effects. It validates the selected model before starting an activation, rechecks member settings after asynchronous preparation, and uses the existing child lifecycle and Session logging. The first delegation enables the Session's shared team task board. The [client controller](src/client/controller.ts) uses revision-checked configuration writes and waits for its requests during disposal.

[Member runtime](src/member-runtime.ts) stores accepted capability configuration in the `xlx_team_capabilities` storage domain before child creation. The child id selects that immutable admission snapshot during creation and cold resume. Back up this domain with the Session store. Child-owned plugins mount MCP transports, temporary skill directories and database tools; child disposal closes transports, removes resources and drains database operations. [Database validation](src/database.ts) checks SQL using node-sql-parser and binds values with mysql2.

</details>

<a id="model-experience"></a>
## Model Experience

The root agent receives `team_members` and `team_delegate` when the plugin has an enabled member available to the session. With XLX Auth installed, the session's role grants determine which members the lead can see, start, or message again. A restricted session needs a fresh delegation to resume work assigned before member identifiers were recorded. Delegation logs the saved role and assigned task in the child's initial message and returns its runtime name.

<a id="known-limitations"></a>
## Known Limitations

Automatic task division depends on the lead model's decisions. Members use the existing subagent concurrency and depth limits. Tasks already started retain their accepted role and model; editing, disabling or deleting a definition affects future delegations. Disabling this plugin does not cancel running children or clear the Session's team board. Role instructions are guidance, not a filesystem permission policy. The settings UI is for Web; it does not add a desktop settings page.

Accepted capability snapshots also survive member edits and removal; credentials resolve again at each database operation or MCP connection. Keep the plugin installed to restore these capabilities on cold resume. Scope isolation controls discovery and registration, not operating-system isolation: configured processes and scripts use the server's existing execution permissions. Use database grants and the normal preset/sandbox configuration for access control.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

The bundle is maintained under `plugins/` and builds with the repository's shared client bundler. The Host configuration schema must survive JSON serialization for browser form validation. Reuse the native subagent runtime, model catalog, controls and localization dictionaries when extending it.

</details>
