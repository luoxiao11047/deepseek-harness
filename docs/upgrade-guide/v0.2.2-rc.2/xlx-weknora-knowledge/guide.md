---
kind: upgrade-guide
description: "XLX Auth adds WeKnora settings and grants to its account database."
---

# XLX Auth knowledge grants

English | [中文](guide.zh.md)

## Change

XLX Auth adds a local WeKnora catalog, connection settings and knowledge grants to its SQLite account database. Existing accounts, roles and store grants stay in the database. Earlier plugin versions cannot open the migrated database.

Each user or role grant applies to the entire library. Library store classifications from earlier builds are ignored. Review existing grants that relied on a library’s store classification before upgrading.

## Migration

1. Back up the XLX Auth SQLite account database before installing the updated plugin. Restart Web to apply the migration.
2. In **User permissions → Manage knowledge bases**, save and sync the WeKnora connection. Grant access to the library from the user or role’s knowledge permissions.
3. Remove `storeIds` and `afterStore` from requests to the four `knowledge_*` MCP tools. Verify access with `knowledge_libraries`.
4. Restore the backup before running a plugin that predates knowledge grants.
