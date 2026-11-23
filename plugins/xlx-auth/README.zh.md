# DSH 项目用户权限

[English](README.md) | 中文

插件在当前 DSH Web 服务内提供登录和授权。管理员从左侧栏的「用户权限」管理用户、角色、账号启停和密码。账号数据库独立于业务数据库和 DSH 会话存储。

后台登录要求账号拥有 `admin` 角色。插件同时提供 MCP 客户端的 OAuth 授权。

## 安装与配置

本插件依赖 `connection.registerBrowserAuthentication` 接口，需要使用本仓库构建的 DSH。从源码安装时，在仓库根目录执行以下命令：

```powershell
pnpm --dir plugins/xlx-auth install --ignore-workspace --frozen-lockfile
pnpm dsh plugin --profile web add ./plugins/xlx-auth
```

在 Web profile 的 `cordis.patch.yml` 中指定配置文件，或设置 `DSH_XLX_AUTH_CONFIG`。配置字段为 `database`（SQLite 绝对路径）、`bootstrapUser`（首个管理员用户名）和 `workspacesDirectory`（用户工作区的绝对根路径）。首次创建空数据库前通过 `DSH_XLX_BOOTSTRAP_PASSWORD` 设置 6–256 个字符的管理员密码；数据库已有账号时不使用该变量。密码长度按浏览器表单的 UTF-16 长度计算，前后端限制一致。配置文件与数据库应仅允许运行 DSH 的系统账号读取。

```yaml
- id: xlx-auth
  config:
    file: C:/private/dsh-project-auth.json
```

插件组合层将 Connection 的 `authentication` 设置为 `plugin`，禁用原生启动 token 和 `/connect` 认证。账号插件缺失、启动失败或卸载时，项目接口拒绝访问。卸载时必须同时恢复 Connection 的原生认证配置。旧的独立网关配置不能启动此版本；其 SQLite 账号和密码可以保留使用。

## OAuth 授权

管理员打开「用户权限 → OAuth 授权 → 配置 MCP」，勾选「启用 MCP」，填写完整的资源地址，例如 `http://localhost:3080/mcp`。非回环地址使用 HTTPS，反向代理保留资源地址的 Host。也可在 Web profile 的 `cordis.patch.yml` 中设置 `xlx-auth.config.mcpResource` 作为初始地址；管理员保存的配置优先。

用户可直接打开 DSH 站点的 `/authorization/`，使用具备「使用 MCP」权限的已有账号登录。没有待授权请求时，页面会提示从 MCP 客户端发起连接。已有请求时，核对当前账号并点击「授权」。点击「切换账号」可以退出当前登录，使用其他账号登录后继续本次授权。授权成功后，页面会自动回调 MCP 客户端。

MCP 客户端需要支持动态注册、授权码和 S256 PKCE。本机客户端使用带显式端口的回环回调，主机名须与 DSH 登录页不同，例如 `http://127.0.0.1:8787/callback`。HTTPS `/dsh/mcp` 也接受 WorkBuddy 和 CodeBuddy 官方白名单内的云端 HTTPS 回调。

访问凭据有效期为一小时。重启 DSH Web 或停用 MCP 会使访问凭据失效。WorkBuddy 云端客户端可用轮换式刷新凭据换取新访问凭据，每次刷新会检查当前账号。刷新凭据有效期为 30 天，摘要与客户端 ID 一起按资源地址保存在账号数据库旁的 SQLite 文件中。本机客户端在访问凭据失效时重新授权。

## 用户和角色

在「用户权限 → 用户管理」新增或编辑用户时可以填写昵称。OAuth 授权页和账号专属工作区用昵称显示身份。未填写时显示「用户」加账号编号。用户名以小写字母或数字开头，最多 63 个字符，可包含小写字母、数字、下划线和短横线。手机号可直接作为用户名，用于登录和账号管理。修改昵称会同步账号专属工作区标题，原目录和会话继续使用。

首次安装创建 `admin` 和 `user` 两个角色，其他角色在「管理角色」手动添加。新建用户时手动选择角色。旧版的 `member` 会迁移为 `user` 并保留授权。如果已存在 `user`，两个角色各自保留。详见[角色编码迁移指南](../../docs/upgrade-guide/v0.2.2-rc.2/xlx-default-user-role/guide.zh.md)。

创建角色时填写显示名称和唯一编码，例如「公司员工」和 `company-staff`。名称支持中文，可单独修改。编码以小写英文字母开头，可包含小写英文字母、数字、下划线和短横线，创建后用于用户分配、门店及智能体授权。角色列表和角色选择支持名称或编码的前缀查询。

插件启动时将现有角色的名称初始化为其编码。升级前备份账号 SQLite 数据库；如需回退到旧版插件，使用升级前的备份。

新建的默认 `user` 角色启用「使用 MCP」。普通用户从 MCP 客户端发起 OAuth 授权，在有效请求的登录页验证身份。首次授权调用会准备用户专属工作区。MCP 提供 `dsh_create_session`、`dsh_list_sessions`、`dsh_send_message` 和 `dsh_read_replies`，所有账号的调用都受工作区和会话归属限制。子会话继承父会话的用户归属。

`admin` 是唯一能登录后台的角色，拥有项目所有设置、工作区和会话的访问权限。任一已分配角色具有「使用 MCP」权限即可授权 MCP。修改用户或角色的「使用 MCP」权限会撤销相关登录并关闭已认证的后台连接。系统要求至少保留一个已启用的 `admin` 账号。编辑用户时不填写密码表示保留原密码。

安装智能体团队插件后，在「用户权限 → 管理角色」编辑角色，在「授权智能体」中勾选可委派的成员。会话按归属账号的角色合并授权。后台中没有账号归属的会话使用 `admin` 角色的授权。普通角色初始没有成员权限，`admin` 初始授权全部成员。取消「授权全部智能体」后，可以为 `admin` 选择具体成员。

设置页显示用户和角色总数，点击“管理用户”或“管理角色”打开列表弹窗。列表支持名称前缀查询、重置和每页 10 条的服务端分页；用户列表还支持启用状态筛选。新增和编辑在同一弹窗中完成，返回列表时保留查询条件和页码。角色选择也按页查询，已选角色与当前页角色合并为一个去重列表，跨页保留且可取消选择。查询使用名称索引和游标翻页，账号角色按当前页批量读取，不加载全量账号或使用深 OFFSET。窄窗口下表格转为可滚动的记录卡片。

## 门店授权

普通账号至少需要一家有效授权门店才能使用 MCP。直接和角色授权取并集；没有门店时，`/mcp` 返回 HTTP 403（`no-authorized-stores`，无授权门店）。每次请求读取当前授权，`admin` 角色免除这项入口限制。

在「用户权限 → 管理角色」点击角色行的「门店授权」，为该角色的所有用户设置共享门店。在「管理用户」点击用户行的「门店授权」，可为该用户直接绑定额外的门店。用户列表显示直接授权和所有所属角色授权去重后的门店数，角色列表显示该角色绑定的门店数。撤销一份授权后，同一门店仍可通过其他授权来源访问。

在「添加门店」可按门店编号、加盟商、门店代码或地址搜索，支持全选本页和跨页选择，单次最多授权 100 家。Doris 提供只读门店目录，绑定记录保存在当前项目的 SQLite 中。

智能体团队的 `team_database` 使用会话归属账号的实时授权。为每张开放的业务表指定存放同一业务门店编号的字段，才能执行数据查询。详见[智能体团队数据库配置](../xlx-agent-team/README.zh.md#use-this-package)。

在安装的 `xlx-auth` 插件目录中（与 `index.js` 同级）创建 `database.json`。源码运行时路径为 `plugins/xlx-auth/database.json`。按下面的格式填写连接参数并重启 Web。使用可读取 `mds_franchisee` 和 `mds_franchisee_extend` 的只读账号。`passwordRef` 指定 DSH 凭据名称，也可使用同名环境变量。默认开启 TLS 并校验服务端证书。`tls` 设为 `false` 时 Doris 连接使用未加密的 MySQL 协议。不配置目录时仍可查看或撤销已有绑定。部署或重新安装插件时需单独放置此配置文件。已有配置的部署按[迁移指南](../../docs/upgrade-guide/v0.2.2-rc.2/xlx-auth-database-config/guide.zh.md)搬移配置。

```json
{
  "host": "doris.internal",
  "port": 9030,
  "database": "business",
  "username": "store_directory_reader",
  "passwordRef": "DSH_XLX_DORIS_PASSWORD",
  "tls": true,
  "timeoutMs": 5000
}
```

### 店长和员工助手

在智能体团队中创建「店长 AI 助手」和「员工 AI 助手」，记下各自的成员 ID。在「管理角色」用编码 `store_manager` 和 `employee` 新建对应角色，启用「使用 MCP」，在每个角色的「授权智能体」中勾选自己的助手。店长一般按账号绑店，员工可继承角色门店并按账号补充。

在 `DSH_XLX_AUTH_CONFIG` 指向的账号 JSON 中加入 `"storeAssistants": { "store_manager": "manager-assistant", "employee": "employee-assistant" }`，把示例值替换成实际成员 ID，重启 Web 后在 MCP 客户端刷新工具。新增业务时，在智能体团队写清助手职责，为角色授权该成员，再把成员 ID 加入该角色的 `storeAssistants` 配置。一个角色有多个助手时，用成员 ID 数组。

普通 MCP 对话使用 `dsh_create_session` 和 `dsh_send_message`。新会话默认启用团队协作，已有会话在首次收到 MCP 消息时应用默认值。已保存的团队开关优先。主智能体按职责从当前账号获授权的成员中委派任务。

`dsh_store_message` 接收 `question`。主智能体根据问题和已授权助手的职责选择成员。返回 `clarify_intent` 时请用户补充问题。多家门店且未指定时返回分页门店选项。选店后重新提交原问题及门店 ID，用户明确要求全部授权门店时可提交 `stores: "all"`。单次最多 100 家。指定任一未授权门店时，整个请求被拒绝。已有客户端可保留 `role` 作为额外的角色筛选条件。

工具通过 Doris 门店目录读取已选门店的档案，以 `mds_franchisee.data_id` 为授权编号。订单、营收等指标需要为对应的助手配置经过核验的业务数据源。助手运行期间撤销角色或门店授权，MCP 不返回该次答复。

## WeKnora 知识库

在「用户权限 → 管理知识库 → 连接配置」保存 WeKnora 服务地址、可选空间 ID 和检索凭据名称，返回目录后点「同步知识库」。凭据由 DSH 管理，使用具有 WeKnora 检索权限的 API Key。目录同步保留原有分类和授权，同步失败保留上次目录，下线的库停止检索。

在用户或角色行的「知识库授权」直接为目录中可用的库添加「仅查看」或「查看和搜索」权限。有效知识库权限取用户直授与所有角色授权的并集。MCP 登录仍按账号的门店准入规则执行。管理员也需获得对应的知识库授权。

MCP 提供 `knowledge_libraries`、`knowledge_documents`、`knowledge_preview` 和 `knowledge_search`。门店助手用 `team_knowledge_search` 检索当前账号获授权的知识库。撤销授权后，新检索和预览按当前授权处理，历史会话中已有的回复仍可读取。

## 当前限制

多个账号共用 DSH 进程和系统身份，工具执行的操作系统沙箱与文件访问限制由 DSH 部署承担。已运行的模型任务会在账号退出登录后继续。

## 验证

启用 MCP 后，用具有「使用 MCP」权限的普通账号在客户端发起授权，登录并确认授权。调用 `dsh_list_sessions`，确认客户端只列出该账号的会话。使用同一账号直接登录 Web 后台应被拒绝。
