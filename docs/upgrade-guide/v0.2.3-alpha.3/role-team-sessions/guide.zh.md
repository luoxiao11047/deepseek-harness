---
kind: upgrade-guide
description: "旧读取方会拒绝包含新增角色团队必需记录的 Session。"
---

# 角色团队 Session 读取方

[English](guide.md) | 中文

## 变更

使用角色团队会写入 `workspace-team/configure`、`workspace-team/review` 和 `workspace-team/assignment` 记录。用户直接配置 Session，或新根 Session 在首个模型请求前采用全局名单时，Host 都会写入相同的配置记录。不认识这些必需事件名称的构建会拒绝读取该 Session。未启用角色团队的 Session 保留原有读取语义。[持久化记录](../../../persistence-changes/2026-12-05-role-team-workspace.zh.md)说明兼容性与验证结果。

配置成员描述、启用状态或专属资源时，系统还会在名单前写入必需的 `workspace-team/capabilities` 记录。新创建的成员 Session 在执行前也会写入该记录。不认识该事件的旧构建会拒绝读取 Session，避免在缺少已配置成员资源的情况下继续工作。已接受的资源还使用 profile 的 `team_member_capabilities` 存储域；秘密值保留在 Credentials 中。

首次派发分阶段任务或提交分阶段提案时，根 Session 会写入必需的 `workspace-team/delivery-workflow` 事件。不认识此事件的读取方会拒绝打开该 Session。会话一旦采用分阶段交付便无法退回旧流程。在此之前，既有审批与派单保留原意；此后，架构和原型均须重新获批，用户再单独决定是否通过最终验收。[分阶段交付持久化记录](../../../persistence-changes/2026-12-07-staged-team-delivery.zh.md)列出了受影响的记录。

## 迁移

1. 开始分阶段交付前，请更新所有会打开该根 Session 的 DSH 安装。构建须包含 `@deepseek-ai/dsh-team-workspace`，并识别 `workspace-team/capabilities` 与 `workspace-team/delivery-workflow`。已采用分阶段交付的 Session 需用更新后的读取方打开。
2. 保留完整 Session 记录。移动或恢复 Session 时，需保留 profile 的存储域数据和引用的 Credentials。无需手动转换或删除数据。
3. 打开根 Session 及其团队视图，确认配置的成员、当前需求决定和任务会话均可查看后再继续工作。
4. 打开左侧导航的**团队管理**，管理默认名单。启用名单后，请新建根会话，确认团队视图显示相应成员。已有会话继续使用各自保存的名单。
5. 对于配置了专属技能或 MCP 服务的成员，确认首项任务启动时使用了配置的资源。已接受的存储数据缺失或凭据不可用会阻止启动；重试前需恢复这些数据。
6. 要让已有团队采用[分阶段交付](../../../../packages/team/team-workspace/README.zh.md#requirements-and-assignments)，请先派发架构规划任务或提交三张架构图。确认团队视图已显示待批的架构版本，获批后再规划原型。
