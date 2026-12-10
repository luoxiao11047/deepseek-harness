# Member skills and MCP design

English | [中文](2026-12-05-member-capabilities-design.zh.md)

## Summary

The approved change lets each configured team member add private skills and MCP servers while retaining inherited shared capabilities. The user has authorized changes in the team assembly and configuration layers. The existing agent loop, model providers, subagent provider, skill services and MCP client remain the implementation owners of their existing behavior.

## Member configuration

Each member has `id`, `name`, `role`, optional `description`, `enabled` defaulting to `true`, role instructions in `instructions`, and the existing independent `model` selection. Optional `capabilities` contains `skills` and `mcp` lists. Disabled members cannot receive assignments.

Each skill contains `name`, `description`, `enabled` and `files`. Files contain relative paths and base64 content. A ZIP import validates archive type, normalized relative paths, entry count and decoded size before accepting a skill. Absolute paths, traversal and unsupported entries are rejected. Each skill has its own enable switch.

Each MCP entry contains `name`, `enabled`, `transport` (`stdio` or `streamable-http`) and the applicable `command`, `args`, `env`, `cwd`, `url`, `headers` and `timeoutMs`. Environment and header configuration supports Credentials references. Secret values are resolved at runtime and are not stored in team profiles or Session events.

The member editor groups Basic, Instructions, Model, Skills and MCP fields. Skills support ZIP import and independent list controls. MCP supports HTTP and STDIO configuration. Member-specific resources are available only to that member; the coordinator and other members do not receive them.

## Acceptance and lifetime

Before the first assignment starts a member, the team service persists the accepted member configuration and capability snapshot. A serial `agent/created` listener mounts the existing `skill-filesystem` and `mcp-client` plugins on that member's `agent.ctx` before execution. The member retains shared inherited capabilities. Duplicate dispatch does not duplicate mounted resources.

Cold recovery uses the accepted snapshot, including its files and credential references. Later profile changes affect newly configured teams only; existing configured Sessions retain their saved configuration. Disposing the member releases its plugins, MCP connections and temporary skill files through the owning lifecycle. Configuration, missing-resource and connection failures are visible and stop dependent work.

## Scope and verification

The reference implementation is `plugins/xlx-agent-team` in a local reference checkout; only its per-member skill and MCP assembly informs this change. Database, knowledge-base and store-business integrations are excluded.

Focused verification covers configuration defaults, ZIP rejection, secret-reference persistence, member isolation, dispatch ordering, duplicate activation, cold recovery and disposal. The real Web flow and GUI recording cover member configuration and visible failures. Package documentation is updated against the resulting implementation, with persistence acknowledgements and generated references owned by their existing tooling.
