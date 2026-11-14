---
kind: upgrade-guide
description: "Team database reads require authorized store IDs and a store column for every table."
---

# Team database store authorization

English | [中文](guide.zh.md)

## Change

`team_database` now scopes SQL reads and execution plans to the stores granted directly to the session's account or through its roles. Every requested store must be authorized. Queries need the account association, selected store IDs, and a configured store ID column on each source table.

## Migration

1. Back up the XLX Auth SQLite database and upgrade `dsh-xlx-auth` and `dsh-xlx-agent-team` together. XLX Auth adds role store grants and initializes existing display names from role codes. Restore the backup if you need to run the previous plugin version.
2. In **User permissions**, use **Manage roles** to grant stores shared by a role and **Manage users** to grant stores to an individual account.
3. For each table used by the team database, select the **Store ID column** from its approved columns, save the member, and start a new delegation from an account-owned session. Verify the **stores** action and supply the selected IDs to both **explain** and **query**.
