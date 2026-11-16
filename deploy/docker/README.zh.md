# dsh Docker 部署

[English](README.md) | 中文

在 Linux 服务器上从仓库根目录构建并启动 Compose 项目 `dsh`。镜像从当前 checkout 构建 Web 和两个 XLX 插件。默认把宿主机的 `/data/deepseek-harness` 挂载到容器的 `/data`，便于升级与备份。

## 首次启动

```sh
sudo install -d -m 0750 -o 1000 -g 1000 /data/deepseek-harness
sudo install -d -m 0700 -o 1000 -g 1000 /data/deepseek-harness/auth
sudo sh -c 'umask 077; set -C; openssl rand -base64 24 > /data/deepseek-harness/auth/bootstrap-password'
sudo chown 1000:1000 /data/deepseek-harness/auth/bootstrap-password
export DSH_CLIENT_COMMIT_HASH="$(git rev-parse HEAD)"
docker compose up -d --build
docker compose logs -f web
```

默认在 Docker 宿主机的 `127.0.0.1:3080` 提供后台与 `/authorization/`。首个管理员是 `admin`，初始密码保存在宿主机的 `auth/bootstrap-password`。首次登录后可以在用户权限中修改密码。已存在的账号库在升级时直接复用。

公开部署时，把可信证书链和私钥放入挂载目录并赋予 UID 1000 读取权限。把 `DSH_BIND_ADDRESS` 设为对外监听的宿主地址，把 `DSH_WEB_TRUSTED_HOST` 和 `DSH_WEB_PUBLIC_URL` 设为浏览器访问的地址，并把 `DSH_WEB_TLS_CERT`、`DSH_WEB_TLS_KEY` 设为容器内证书路径。授权中心使用 `/authorization/`，MCP 资源地址使用同一 HTTPS origin 下的 `/mcp`。

## 数据与升级

| 宿主机子目录 | 内容 |
| --- | --- |
| `dsh/` | DSH 会话、附件、凭据、设置、Web profile、插件安装清单及依赖 |
| `auth/` | 账号、角色、授权、SQLite 文件与 OAuth 客户端注册 |
| `agents/` | 用户级技能 |
| `workspaces/` | 用户工作区文件 |

升级前停止容器并备份以上目录。换到新的源码版本后，在同一目录运行 `export DSH_CLIENT_COMMIT_HASH="$(git rev-parse HEAD)"` 和 `docker compose up -d --build`，沿用同一宿主机挂载路径。运行时安装到 Web profile 的插件随 `dsh/profiles/web/` 保留。镜像自带的本地 XLX 插件从 `/opt/deepseek-harness/plugins` 安装，容器重建后仍由启动器自动加载。

从容器内安装其他插件时使用 `docker compose exec web pnpm --dir /opt/deepseek-harness dsh plugin --profile web add <插件包名>`。本地路径插件的源码也要位于持久化目录，或者随镜像一起构建。旧的 Windows 插件依赖需要在 Linux 容器内重新安装。

Doris 门店配置可保存为宿主机 `auth/store-directory.json`。容器将此文件链接到插件查找的位置，启动时读取。配置项 `passwordRef` 对应 DSH 凭据，敏感值可保存在 `dsh/.env`。DeepSeek 模型凭据同样通过 `dsh/.env` 或 Web 模型设置管理。

重启后已发放的 MCP OAuth 访问令牌需要重新授权。账号、权限和已注册的客户端随 SQLite 文件保留。
