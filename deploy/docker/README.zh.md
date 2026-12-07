# Docker 部署

[English](README.md) | 中文

该目录把本地构建的 Linux 发布包与 SQLite 密码认证插件一起打包。镜像从 Debian 基础层独立构建，运行用户为 `10001:10001`，持久化目录为 `/var/lib/dsh-team-docker`。

本地先准备项目 Linux 发布包，并使用 Node.js 24.22.3 或更新版本运行打包脚本。

```powershell
./deploy/docker/build.ps1 -PackageArchive ./dist/deploy/dsh-team-linux-x64.tar.gz
```

脚本使用已构建的依赖声明执行 TypeScript 检查，构建认证插件，将应用、Linux Node、部署文件与插件压缩成新的 Docker 构建上下文。Windows bsdtar 使用一级 gzip 压缩，完整性检查通过后发布 `*-context.tar.gz` 并输出 SHA-256。上传该文件，在服务器的独立构建目录解压后构建镜像。

```sh
docker build -t dsh-team:password-RELEASE .
```

首次启用前，将账号库放到 `/var/lib/dsh-team-docker/auth/accounts.sqlite`，并按[认证说明](auth/README.zh.md)通过标准输入设置初始密码。账号库目录权限为 `0700`，文件权限为 `0600`，所属用户和组为 `10001:10001`。

将 `compose.yaml` 和 `deploy.sh` 放在 `/opt/dsh-team`。生产配置可存放在同目录 `.env`，每次成功部署后 `release.env` 记录当前镜像。后续直接执行部署脚本。

```sh
cd /opt/dsh-team
bash deploy.sh dsh-team:password-RELEASE
```

需要在本次发布中验收实际密码登录时，使用静默输入并通过标准输入传递密码。

```sh
read -rs -p 'Admin password: ' deployment_password
printf '\n'
printf '%s' "$deployment_password" | bash deploy.sh dsh-team:password-RELEASE --password-stdin
unset deployment_password
```

普通验收使用一次性会话检查页面与 WebSocket，`--password-stdin` 额外验证提供的账号密码能完成登录。密码仅通过标准输入传递。

脚本独占部署锁，等待新容器通过健康检查，再执行镜像内的完整验收，包括登录入口、认证后的页面和 WebSocket。验收失败时恢复此前的镜像，保留原镜像和发布记录。验收成功后原子更新 `release.env`，随后删除此前容器使用的 `dsh-team` 镜像标签。其他容器仍引用该镜像或标签已变化时会保留镜像并返回状态码 `2`，新版本保持运行。

容器默认通过 `127.0.0.1:3080` 提供服务，公网入口为 `https://shukei.cn/dsh/`。代理须保留 `Host`、`Origin` 和 WebSocket 升级头，按 `/dsh/` 路径转发并移除该前缀。认证插件按公开地址生成 Cookie 的 `Path=/dsh/`，代理应直接保留此 Path。

可通过环境变量或 `.env` 设置 `DSH_WEB_PUBLIC_URL`、`DSH_WEB_TRUSTED_HOST`、`DSH_WEB_HOST_PORT` 和 `DSH_STATE_DIR`。使用 Compose 手工重建服务时加载发布记录。

```sh
docker compose --env-file .env --env-file release.env up -d --no-build web
```

`.env` 不存在时省略对应的 `--env-file .env` 参数。部署脚本的容器名和项目名默认均为 `dsh-team`，可通过进程环境 `DSH_CONTAINER_NAME` 和 `DSH_COMPOSE_PROJECT` 指定。
