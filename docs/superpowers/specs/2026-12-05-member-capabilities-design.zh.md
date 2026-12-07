# 成员技能与 MCP 设计

[English](2026-12-05-member-capabilities-design.md) | 中文

## 摘要

已确认的改动允许每个配置好的团队成员添加专属技能和 MCP 服务器，并保留继承的公共能力。用户已授权修改团队装配与配置层。现有 agent loop（智能体循环）、模型提供方、subagent 提供方、技能服务和 MCP 客户端继续负责各自现有行为。

## 成员配置

每个成员包含 `id`、`name`、`role`、可选的 `description`、默认为 `true` 的 `enabled`、存放角色提示词的 `instructions`，以及现有的独立 `model` 选择。可选的 `capabilities` 包含 `skills` 和 `mcp` 列表。禁用成员不能接受任务。

每项技能包含 `name`、`description`、`enabled` 和 `files`。文件包含相对路径和 base64 内容。ZIP 导入在接受技能前校验压缩包类型、规范化相对路径、条目数量和解码后大小。绝对路径、路径穿越和不支持的条目会被拒绝。每项技能均有独立开关。

每项 MCP 配置包含 `name`、`enabled`、`transport`（`stdio` 或 `streamable-http`），以及适用的 `command`、`args`、`env`、`cwd`、`url`、`headers` 和 `timeoutMs`。环境变量与请求头配置支持 Credentials 引用。秘密值在运行时解析，不写入团队 profile 或 Session 事件。

成员编辑器分为基本信息、提示词、模型、技能和 MCP 区域。技能支持 ZIP 导入和独立列表控制。MCP 支持 HTTP 和 STDIO 配置。成员专属资源仅该成员可用，协调者和其他成员不会获得这些资源。

## 接受与生命周期

首次派发启动成员前，团队服务持久化已接受的成员配置与能力快照。串行 `agent/created` 监听器在执行前将现有 `skill-filesystem` 和 `mcp-client` 插件挂载到该成员的 `agent.ctx`。成员保留继承的公共能力。重复派发不会重复挂载资源。

冷恢复使用已接受的快照，包括文件与凭据引用。后续 profile 修改只影响新配置的团队；已配置的 Session 保留其保存的配置。成员销毁时通过所属生命周期释放插件、MCP 连接和临时技能文件。配置错误、资源缺失和连接失败均可见，并停止依赖这些资源的工作。

## 范围与验证

参考实现为 `D:/Code/deepseek-harness/plugins/xlx-agent-team`；本次仅参考其成员专属技能与 MCP 装配。数据库、知识库和门店业务集成不在范围内。

针对性验证覆盖配置默认值、ZIP 拒绝、秘密引用持久化、成员隔离、派发顺序、重复激活、冷恢复和销毁。真实 Web 流程与 GUI 录制覆盖成员配置和可见失败。包文档根据最终实现更新，持久化确认与生成引用由现有工具负责。
