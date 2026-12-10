---
kind: upgrade-guide
description: Docker 部署需要配置自己的公网入口，不再依赖此前特定站点的默认地址。
---

# 配置 Docker 公网入口

[English](guide.md) | 中文

## 变更

Docker 配置与部署验证器使用 `https://example.com/dsh/` 作为通用示例。此前依赖特定站点默认值的部署需要提供自己的公网 URL 和可信主机。已明确配置的部署设置保留原值。

## 迁移

1. 参考[示例文件](../../../../deploy/docker/.env.example)，在部署 `.env` 中设置 `DSH_WEB_PUBLIC_URL` 和 `DSH_WEB_TRUSTED_HOST`。URL 以 `/` 结尾；公网端口不是协议默认端口时，可信主机中包含该端口。
2. 保留已有账号数据库与状态卷。配置反向代理保留 Host、Origin 和 WebSocket 头，并移除已配置的路径前缀。
3. 针对自己的公网入口执行[部署验证](../../../../deploy/docker/README.zh.md)，确认密码登录和已认证 WebSocket 通过后再删除旧镜像。
