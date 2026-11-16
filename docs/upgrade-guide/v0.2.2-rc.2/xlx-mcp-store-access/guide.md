---
kind: upgrade-guide
description: "XLX Auth requires a store grant for ordinary MCP accounts."
---

# XLX MCP store access

English | [中文](guide.zh.md)

## Change

XLX Auth returns HTTP 403 with `no-authorized-stores` on `/mcp` when an ordinary account has no direct or role-based store grants. This applies to existing OAuth tokens on their next request. Accounts with the `admin` role can use MCP without store grants.

## Migration

1. In **User permissions → Manage users** or **Manage roles**, grant at least one store to each ordinary account that should use MCP.
2. Call `dsh_list_sessions` from the account's MCP client to verify access. If the response is `no-authorized-stores`, check the account's direct grants and role assignments.
