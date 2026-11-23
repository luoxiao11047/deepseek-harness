/** Opens the local user and role lists from User permissions in the Web sidebar. */
window.__ModuleLoader__.load({
  id: 'dsh-xlx-auth',
  factory(require) {
    const React = require('react')
    const {
      Button,
      Input,
      Checkbox,
      Modal,
      Pill,
      SegmentedControl,
      Tooltip,
      IconCheckOutlineRegular,
      IconEditOutlineRegular,
      IconFolderOpenOutlineRegular,
      IconLinkOutlineRegular,
      IconPlusOutlineRegular,
      IconRefreshOutlineRegular,
      IconSearchOutlineRegular,
      IconSettingsOutlineRegular,
      IconShieldOutlineRegular,
      IconTrashOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement
    const NS = 'xlxAuth.permissions'
    const PANEL_ID = 'user-permissions'
    const SECTIONS = 'xlx-auth.permissions.sections'
    const storeZh = {
      knowledge: '知识库', knowledgeAccess: '知识库授权', weknora: 'WeKnora 连接', weknoraUrl: '服务地址',
      weknoraTenant: '空间 ID（可选）', weknoraCredential: '检索凭据名称', syncKnowledge: '同步知识库',
      knowledgeInactive: '已下线',
      grantKnowledge: '添加授权', chooseKnowledge: '选择知识库', noKnowledge: '暂无知识库',
      knowledgeSaved: '已保存', knowledgeSynced: '已同步 {count} 个知识库',
      knowledgeCredentialMissing: '未找到 WeKnora 凭据', knowledgeConnectionError: '无法连接 WeKnora，请检查连接配置',
      knowledgeInvalidSettings: '请检查服务地址和凭据名称',
      manageKnowledge: '管理知识库', knowledgeSettings: '连接配置', knowledgeNotConfigured: '尚未配置 WeKnora 连接',
      knowledgeNoMatches: '没有匹配的知识库', knowledgeNameSearch: '按知识库名称搜索',
      knowledgeNoGrants: '尚未授权知识库', knowledgeNoGrantOptions: '没有可添加的知识库',
      knowledgeReadOnly: '仅查看', knowledgeReadSearch: '查看和搜索', knowledgeEditGrant: '编辑授权',
      knowledgePage: '第 {page} 页',
      knowledgeSyncing: '同步中…', knowledgeSelection: '已选知识库',
      storeAccess: '门店授权', assignedStores: '已授权门店', storeCount: '授权门店数', addStores: '添加门店',
      storeSearch: '搜索门店编号、代码、加盟商或地址', noAssignedStores: '尚未授权门店', noStoreResults: '未找到匹配门店',
      selectedStores: '已选 {count} 家', revokeStore: '撤销授权', storeRevoked: '已撤销门店授权',
      storesGranted: '已新增 {count} 家门店授权', storeDirectoryDisabled: '请先在服务端配置 Doris 门店库',
      storeCredentials: '门店库缺少密码凭据', storeDirectoryUnavailable: '无法加载门店目录，请检查 Doris 连接后重试',
      storeUnavailable: '部分门店已退店、不存在或编号重复，请重新搜索', storeUserDisabled: '只有启用的账号可以添加门店授权',
      storeUserMissing: '找不到此账号，请刷新用户列表', storeBatchLimit: '每次最多选择 100 家门店',
      storeRoleMissing: '找不到此角色，请刷新角色列表', directStores: '直接授权的门店',
      selectStorePage: '全选本页', clearStorePage: '取消本页全选',
      previousStorePage: '上一页', nextStorePage: '下一页',
    }
    const storeEn = {
      knowledge: 'Knowledge bases', knowledgeAccess: 'Knowledge access', weknora: 'WeKnora connection', weknoraUrl: 'Service URL',
      weknoraTenant: 'Workspace ID (optional)', weknoraCredential: 'Retrieval credential name', syncKnowledge: 'Sync knowledge bases',
      knowledgeInactive: 'Unavailable',
      grantKnowledge: 'Add grant', chooseKnowledge: 'Choose a knowledge base', noKnowledge: 'No knowledge bases',
      knowledgeSaved: 'Saved', knowledgeSynced: 'Synced {count} knowledge bases',
      knowledgeCredentialMissing: 'WeKnora credential not found', knowledgeConnectionError: 'Check the WeKnora connection',
      knowledgeInvalidSettings: 'Check the service URL and credential name',
      manageKnowledge: 'Manage knowledge bases', knowledgeSettings: 'Connection settings', knowledgeNotConfigured: 'WeKnora is not configured',
      knowledgeNoMatches: 'No matching knowledge bases', knowledgeNameSearch: 'Search knowledge bases by name',
      knowledgeNoGrants: 'No knowledge bases granted', knowledgeNoGrantOptions: 'No knowledge bases available to grant',
      knowledgeReadOnly: 'View only', knowledgeReadSearch: 'View and search', knowledgeEditGrant: 'Edit grant',
      knowledgePage: 'Page {page}',
      knowledgeSyncing: 'Syncing…', knowledgeSelection: 'Selected knowledge base',
      storeAccess: 'Store access', assignedStores: 'Granted stores', storeCount: 'Store count', addStores: 'Add stores',
      storeSearch: 'Search store ID, code, franchisee, or address', noAssignedStores: 'No stores granted', noStoreResults: 'No matching stores',
      selectedStores: '{count} selected', revokeStore: 'Revoke access', storeRevoked: 'Store access revoked',
      storesGranted: '{count} store grants added', storeDirectoryDisabled: 'Configure the Doris store directory on the server',
      storeCredentials: 'The Doris password credential is missing', storeDirectoryUnavailable: 'Check the Doris connection and retry',
      storeUnavailable: 'Some stores are unavailable or have duplicate IDs. Search again.', storeUserDisabled: 'Only enabled accounts can receive store grants',
      storeUserMissing: 'The account was not found. Refresh the user list.', storeBatchLimit: 'Select at most 100 stores at a time',
      storeRoleMissing: 'The role was not found. Refresh the role list.', directStores: 'Direct store grants',
      selectStorePage: 'Select this page', clearStorePage: 'Deselect this page',
      previousStorePage: 'Previous page', nextStorePage: 'Next page',
    }
    const zh = {
      ...storeZh,
      nav: '用户权限',
      description: '管理当前项目的用户、角色和访问权限',
      users: '用户',
      roles: '角色',
      newUser: '新增用户',
      newRole: '新增角色',
      username: '用户名',
      nickname: '昵称',
      nicknamePlaceholder: '留空使用系统昵称',
      roleName: '角色名称',
      roleCode: '角色编码',
      duplicateRole: '角色编码已存在，请使用其他编码',
      password: '密码',
      passwordHint: '6–256 个字符；编辑用户时留空则保持原密码',
      enabled: '启用账号',
      disabled: '已停用',
      active: '已启用',
      edit: '编辑',
      save: '保存',
      saving: '保存中…',
      cancel: '取消',
      retry: '重试',
      useHarness: '使用 MCP',
      manageAccounts: '登录后台',
      adminHint: '仅 admin 角色可登录后台并管理用户权限',
      isolation: '普通用户通过 MCP 访问自己的工作区和会话',
      roleHint: '用户的有效权限取所有已分配角色的并集',
      teamGrants: '授权智能体',
      allTeamMembers: '授权全部智能体',
      noTeamMembers: '暂无可选的团队成员',
      removedMember: '已移除',
      noRoles: '未分配角色',
      saved: '已保存',
      error: '操作失败，请重试',
      loading: '正在加载用户权限',
      forbidden: '只有项目管理员可以管理用户和角色',
      logout: '退出登录',
      login: '重新登录',
      loginRequired: '登录已失效，请重新登录',
      invalid: '请检查名称、密码及角色',
      lastAdmin: '至少需要保留一个启用的管理员',
      unknownRole: '所选角色已不存在，请刷新后重试',
      usernameHint: '以小写字母或数字开头，可包含下划线和短横线。也可以直接使用手机号',
      roleCodeHint: '使用小写字母开头，可包含数字、下划线和短横线',
      current: '当前用户',
      userManagement: '用户管理',
      roleManagement: '角色管理',
      viewUsers: '管理用户',
      viewRoles: '管理角色',
      userCount: '共 {count} 个用户',
      roleCount: '共 {count} 个角色',
      close: '关闭',
      back: '返回列表',
      search: '查询',
      reset: '重置',
      searchUsers: '按用户名前缀查询',
      searchRoles: '按角色名称或编码前缀查询',
      status: '状态',
      allStatus: '全部状态',
      permissions: '权限',
      actions: '操作',
      previous: '上一页',
      next: '下一页',
      page: '第 {page} 页 · 共 {total} 条',
      empty: '暂无记录',
      noMatches: '没有匹配的记录，请调整查询条件',
      roleSelectionHint: '已选角色始终保留在列表中，可取消勾选',
      editUser: '编辑用户',
      editRole: '编辑角色',
      queryError: '查询条件无效，请检查后重试',
    }
    const en = {
      ...storeEn,
      nav: 'User permissions',
      description: 'Manage users, roles and access to this project',
      users: 'Users',
      roles: 'Roles',
      newUser: 'Add user',
      newRole: 'Add role',
      username: 'Username',
      nickname: 'Nickname',
      nicknamePlaceholder: 'Leave blank for a system-assigned nickname',
      roleName: 'Role name',
      roleCode: 'Role code',
      duplicateRole: 'This role code is already in use. Choose another code.',
      password: 'Password',
      passwordHint: '6–256 characters. Leave blank when editing to keep the password.',
      enabled: 'Enable account',
      disabled: 'Disabled',
      active: 'Enabled',
      edit: 'Edit',
      save: 'Save',
      saving: 'Saving…',
      cancel: 'Cancel',
      retry: 'Retry',
      useHarness: 'Use MCP',
      manageAccounts: 'Sign in to the web app',
      adminHint: 'The admin role can sign in to the web app and manage user permissions.',
      isolation: 'Regular users access their own workspace and sessions through MCP.',
      roleHint: 'A user receives the combined permissions of their assigned roles.',
      teamGrants: 'Authorized teammates',
      allTeamMembers: 'Authorize all teammates',
      noTeamMembers: 'No team members are configured.',
      removedMember: 'Removed',
      noRoles: 'No roles',
      saved: 'Saved',
      error: 'Operation failed. Please retry.',
      loading: 'Loading user permissions',
      forbidden: 'Only project administrators can manage users and roles.',
      logout: 'Sign out',
      login: 'Sign in again',
      loginRequired: 'Your login has expired. Please sign in again.',
      invalid: 'Check the name, password and roles.',
      lastAdmin: 'Keep at least one enabled administrator.',
      unknownRole: 'A selected role is unavailable. Refresh and retry.',
      usernameHint: 'Start with a lowercase letter or digit. Underscores and hyphens are allowed. You can use a phone number as your username.',
      roleCodeHint: 'Start with a lowercase letter. Letters, digits, underscores and hyphens are allowed.',
      current: 'Current user',
      userManagement: 'User management',
      roleManagement: 'Role management',
      viewUsers: 'Manage users',
      viewRoles: 'Manage roles',
      userCount: '{count} users',
      roleCount: '{count} roles',
      close: 'Close',
      back: 'Back to list',
      search: 'Search',
      reset: 'Reset',
      searchUsers: 'Search by username prefix',
      searchRoles: 'Search by role name or code prefix',
      status: 'Status',
      allStatus: 'All statuses',
      permissions: 'Permissions',
      actions: 'Actions',
      previous: 'Previous',
      next: 'Next',
      page: 'Page {page} · {total} records',
      empty: 'No records',
      noMatches: 'No matching records. Adjust your filters.',
      roleSelectionHint: 'Selected roles stay in the list and can be unchecked.',
      editUser: 'Edit user',
      editRole: 'Edit role',
      queryError: 'Check your search filters and try again.',
    }
    const styles = `
      .xlx-permissions-panel{width:100%;height:100%;min-width:0;min-height:0;overflow:auto;scrollbar-gutter:stable;background:var(--dsw-alias-bg-base)}
      .xlx-users{display:flex;flex-direction:column;gap:20px;max-width:960px;box-sizing:border-box;margin:0 auto;padding:max(28px,var(--dsh-frame-top-clearance,0px)) clamp(20px,4vw,48px) 48px;color:var(--dsw-alias-label-primary);font-size:13px;min-width:0}
      .xlx-users h1{font-size:24px;font-weight:500;line-height:1.4;margin:0}.xlx-users h2{font-size:14px;font-weight:500;margin:0}
      .xlx-users p{margin:6px 0 0;line-height:1.6}.xlx-muted{color:var(--dsw-alias-label-tertiary)}
      .xlx-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0}
      .xlx-toolbar>div{min-width:0;overflow-wrap:anywhere}.xlx-toolbar>button{flex-shrink:0}
      .xlx-summary{padding:20px 0;border-bottom:1px solid var(--dsw-alias-border-l2)}
      .xlx-summary p{max-width:420px}.xlx-count{display:block;margin-top:12px;color:var(--dsw-alias-label-secondary)}
      .xlx-actions{display:flex;flex-wrap:wrap;gap:8px}.xlx-editor{display:grid;gap:20px;outline:none}
      .xlx-field{display:grid;gap:8px;min-width:0}.xlx-checks{display:flex;flex-wrap:wrap;gap:12px 20px}
      .xlx-checks>*{min-width:0;overflow-wrap:anywhere}.xlx-status{line-height:1.6;overflow-wrap:anywhere}
      .xlx-team-grants{margin:0;min-width:0;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md)}
      .xlx-team-grants .xlx-checks{max-height:180px;overflow:auto;padding:4px}
      .xlx-skeleton{height:44px;background:var(--dsw-alias-button-ghost-hover);border-radius:8px}
      .xlx-modal{width:min(880px,100%);max-height:100%}.xlx-edit-modal{width:min(620px,100%)}.xlx-modal-content{min-height:0;overflow:auto}
      .xlx-modal-body{display:flex;flex-direction:column;gap:20px;font-size:13px;color:var(--dsw-alias-label-primary);min-width:0}
      .xlx-filters{display:flex;align-items:end;flex-wrap:wrap;gap:12px}.xlx-filters>.xlx-field{flex:1 1 220px}
      .xlx-filters>.xlx-state-filter{flex:1 1 240px}.xlx-filters .xlx-actions{padding-bottom:0}
      .xlx-table-scroll{overflow:auto;max-height:380px;min-height:180px;scrollbar-gutter:stable}
      .xlx-table{border-collapse:collapse;table-layout:fixed;width:100%;text-align:left}
      .xlx-table th{font-weight:500;color:var(--dsw-alias-label-secondary);position:sticky;top:0;background:var(--dsw-alias-bg-layer-2);z-index:1}
      .xlx-table th,.xlx-table td{padding:12px 8px;border-bottom:1px solid var(--dsw-alias-border-l2);overflow-wrap:anywhere;vertical-align:middle}
      .xlx-table th:first-child,.xlx-table td:first-child{padding-left:0}.xlx-table th:last-child,.xlx-table td:last-child{text-align:right;padding-right:0;width:64px}
      .xlx-table th.xlx-row-actions,.xlx-table td.xlx-row-actions{width:112px;white-space:nowrap}
      .xlx-table th.xlx-store-count,.xlx-table td.xlx-store-count{width:92px;text-align:right;font-variant-numeric:tabular-nums}
      .xlx-store-search{flex-wrap:wrap}.xlx-store-search>span{flex:1 1 180px;min-width:0}
      .xlx-store-search>button{white-space:nowrap}
      .xlx-store-list{margin:0;padding:0;list-style:none}
      .xlx-store-list li{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 8px;min-height:38px;padding:8px 0;border-bottom:0.5px solid var(--dsw-alias-border-l3);overflow-wrap:anywhere}
      .xlx-store-list li>small{grid-column:1;min-width:0}
      .xlx-store-list li>label{min-width:0}
      .xlx-table th.xlx-name-column{width:30%}.xlx-table th.xlx-status-column{width:80px}
      .xlx-badge{display:inline-block;padding:3px 8px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-button-ghost-hover);color:var(--dsw-alias-label-secondary)}
      .xlx-empty{padding:48px 12px;text-align:center;color:var(--dsw-alias-label-tertiary)}
      .xlx-pagination{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
      .xlx-modal.xlx-user-list-modal{width:min(760px,100%)}
      .xlx-user-list{gap:12px}
      .xlx-user-list .xlx-filters{gap:8px 12px}
      .xlx-user-list .xlx-filters>.xlx-field{flex-basis:160px}
      .xlx-user-list .xlx-filters>.xlx-state-filter{flex:0 1 auto}
      .xlx-user-list .xlx-table-scroll{min-height:0;scrollbar-gutter:auto}
      .xlx-user-list .xlx-table th,.xlx-user-list .xlx-table td{padding-block:8px}
      .xlx-user-list .xlx-table th.xlx-status-column{width:64px}
      .xlx-user-list .xlx-table th.xlx-store-count{width:76px}
      .xlx-user-list .xlx-empty{padding-block:24px}
      .xlx-user-identity{display:grid;gap:2px}
      .xlx-user-nickname{font-weight:500}
      .xlx-user-meta{display:flex;flex-wrap:wrap;gap:2px 8px;font-size:12px}
      .xlx-user-meta>span{min-width:0}
      .xlx-role-picker{display:grid;gap:12px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l2)}
      .xlx-knowledge-modal{width:min(760px,100%)}
      .xlx-knowledge-editor{width:min(640px,100%)}
      .xlx-knowledge-body{display:grid;gap:16px;min-width:0;outline:none}
      .xlx-knowledge-body p{margin:0}
      .xlx-knowledge-controls{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px}
      .xlx-knowledge-search{display:flex;flex:1 1 300px;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
      .xlx-knowledge-search>span{flex:1 1 125px;min-width:0}
      .xlx-knowledge-search>button,.xlx-knowledge-controls button{white-space:nowrap}
      .xlx-knowledge-list{display:grid;margin:0;padding:0;list-style:none;border-block:1px solid var(--dsw-alias-border-l2)}
      .xlx-knowledge-list>li{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;min-height:52px;padding:8px 0}
      .xlx-knowledge-list>li+li{border-top:1px solid var(--dsw-alias-border-l3)}
      .xlx-knowledge-row-name{min-width:0;overflow-wrap:anywhere;line-height:1.5}
      .xlx-knowledge-row-meta,.xlx-knowledge-item-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
      .xlx-knowledge-row-meta{font-size:12px;color:var(--dsw-alias-label-secondary)}
      .xlx-knowledge-item-actions{justify-content:flex-end}
      .xlx-knowledge-choice{display:flex;align-items:flex-start;gap:10px;min-width:0;cursor:pointer}
      .xlx-knowledge-choice input{margin:3px 0 0;flex:none;accent-color:var(--dsw-alias-label-primary)}
      .xlx-knowledge-choice span{min-width:0;overflow-wrap:anywhere}
      .xlx-knowledge-form{display:grid;gap:14px;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
      .xlx-knowledge-form>.xlx-field:first-child{grid-column:1/-1}
      .xlx-knowledge-empty{display:grid;justify-items:center;gap:8px;text-align:center;padding:30px 12px;color:var(--dsw-alias-label-secondary)}
      .xlx-knowledge-empty>svg{color:var(--dsw-alias-label-tertiary)}
      .xlx-knowledge-pager{display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap;color:var(--dsw-alias-label-secondary)}
      .xlx-knowledge-current{display:grid;gap:10px;padding:12px 0;border-top:1px solid var(--dsw-alias-border-l2)}
      .xlx-knowledge-notice{line-height:1.5;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
      @media(max-width:600px){
        .xlx-knowledge-form{grid-template-columns:minmax(0,1fr)}
        .xlx-knowledge-controls>.xlx-actions{flex-basis:100%}
        .xlx-knowledge-list>li.xlx-knowledge-candidate{grid-template-columns:minmax(0,1fr)}
        .xlx-knowledge-pager{justify-content:space-between}
      }
      @media(max-width:600px){.xlx-toolbar{align-items:flex-start;flex-wrap:wrap}.xlx-table-scroll{max-height:360px}
        .xlx-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
        .xlx-table tr{display:grid;grid-template-columns:minmax(0,1fr) auto;padding:12px 0;border-bottom:1px solid var(--dsw-alias-border-l2);gap:8px}
        .xlx-table td{display:block;grid-column:1;padding:0;border:0}.xlx-table td:last-child{grid-column:2;grid-row:1 / span 4;width:auto;align-self:center}
        .xlx-table td.xlx-store-count{width:auto;text-align:left}
        .xlx-table td[data-label]::before{content:attr(data-label);display:block;color:var(--dsw-alias-label-tertiary);font-size:12px;margin-bottom:4px}}
      @media(max-width:680px){
        .xlx-user-list .xlx-filters>.xlx-field:not(.xlx-state-filter){flex-basis:100%}
        .xlx-user-list .xlx-table-scroll{max-height:360px}
        .xlx-user-list .xlx-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
        .xlx-user-list .xlx-table tbody tr{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);padding:8px 0;gap:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l2)}
        .xlx-user-list .xlx-table td{display:block;grid-column:1;padding:0;border:0}
        .xlx-user-list .xlx-table td:first-child{grid-column:1/-1}
        .xlx-user-list .xlx-table td:nth-child(3){grid-column:2;grid-row:2}
        .xlx-user-list .xlx-table td.xlx-store-count{width:auto;text-align:left}
        .xlx-user-list .xlx-table td.xlx-row-actions{grid-column:2;grid-row:3;width:auto;align-self:center;justify-self:end}
        .xlx-user-list .xlx-table td[data-label]::before{content:attr(data-label);display:block;color:var(--dsw-alias-label-tertiary);font-size:12px;margin-bottom:2px}}
      @media(pointer:coarse){.xlx-modal-body input{font-size:16px}}
    `
    function Feedback({ state, t, retry }) {
      if (!state.error && !state.saved) return null
      return h(
        'div',
        { className: 'xlx-status', role: 'status', 'aria-live': 'polite' },
        state.error
          ? h(
              React.Fragment,
              null,
              t(state.error),
              ' ',
              state.error === 'loginRequired'
                ? h('a', { href: '/_xlx/login' }, t('login'))
                : retry
                  ? h(Button, { size: 'sm', disabled: state.busy || state.loading, onClick: retry }, t('retry'))
                  : null,
            )
          : t('saved'),
      )
    }
    function Pager({ page, data, t, disabled, previous, next }) {
      return h(
        'div',
        { className: 'xlx-pagination' },
        h(
          'span',
          { className: 'xlx-muted', role: 'status' },
          t('page').replace('{page}', page).replace('{total}', data.total),
        ),
        h(
          'div',
          { className: 'xlx-actions' },
          h(
            Button,
            { variant: 'outline', size: 'sm', disabled: disabled || page === 1, onClick: previous },
            t('previous'),
          ),
          h(Button, { variant: 'outline', size: 'sm', disabled: disabled || !data.next, onClick: next }, t('next')),
        ),
      )
    }
    function RolePicker({ data, load, selected, labels, change, t, busy }) {
      const [search, setSearch] = React.useState('')
      const [cursors, setCursors] = React.useState([''])
      const page = data.query.page
      const names = [...new Set([...selected, ...data.items.map((role) => role.name)])]
      const roleLabels = new Map([...Object.entries(labels), ...data.items.map(role => [role.name, role.displayName])])
      const move = async (query, history) => {
        if (await load(query)) setCursors(history)
      }
      return h(
        'div',
        { className: 'xlx-role-picker' },
        h('span', null, t('roles')),
        h('span', { className: 'xlx-muted' }, t('roleSelectionHint')),
        h(
          'div',
          { className: 'xlx-filters' },
          h(Input, {
            value: search,
            maxLength: 63,
            disabled: busy || data.loading,
            placeholder: t('searchRoles'),
            'aria-label': t('searchRoles'),
            onChange: (event) => setSearch(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void move({ search, after: '', page: 1 }, [''])
              }
            },
          }),
          h(
            Button,
            {
              variant: 'outline',
              disabled: busy || data.loading,
              onClick: () => move({ search, after: '', page: 1 }, ['']),
            },
            t('search'),
          ),
        ),
        h(Feedback, { state: data, t, retry: () => load(data.requested) }),
        data.loading
          ? h('div', { className: 'xlx-skeleton', 'aria-label': t('loading'), 'aria-busy': true })
          : h(
              'div',
              { className: 'xlx-checks' },
              names.map((name) =>
                h(Checkbox, {
                  key: name,
                  label: roleLabels.get(name) && roleLabels.get(name) !== name ? `${roleLabels.get(name)} (${name})` : name,
                  checked: selected.includes(name),
                  disabled: busy,
                  onChange: (checked) =>
                    change(checked ? [...selected, name] : selected.filter((value) => value !== name)),
                }),
              ),
            ),
        !data.loading && !data.items.length ? h('span', { className: 'xlx-muted' }, t('noMatches')) : null,
        h(Pager, {
          page,
          data,
          t,
          disabled: busy || data.loading,
          previous: () => move({ ...data.query, page: page - 1, after: cursors[page - 2] }, cursors),
          next: () => move({ ...data.query, page: page + 1, after: data.next }, [...cursors.slice(0, page), data.next]),
        }),
      )
    }
    function Editor({ draft, roleOptions, loadRoles, teamCatalog, t, busy, save, cancel }) {
      const [value, setValue] = React.useState(draft)
      const focus = React.useCallback((node) => node?.focus({ preventScroll: true }), [])
      const field = (key, patch) => setValue((previous) => ({ ...previous, [key]: patch }))
      const user = draft.kind === 'users'
      const identifierHint = t(user ? 'usernameHint' : 'roleCodeHint')
      const teamGrants = value.teamMembers ?? []
      const selectedTeammates = new Set(teamGrants)
      const configuredTeammates = new Set(teamCatalog.map(member => member.id))
      const allTeammates = value.teamMembers === null
      const choices = user ? [] : [
        ...teamCatalog.map(({ id, name }) => ({ id, label: `${name} (${id})` })),
        ...teamGrants.filter(id => !configuredTeammates.has(id))
          .map(id => ({ id, label: `${id} · ${t('removedMember')}` })),
      ]
      return h(
        'form',
        {
          className: 'xlx-editor',
          tabIndex: -1,
          ref: focus,
          onSubmit: (event) => {
            event.preventDefault()
            void save(value)
          },
        },
        !user && h('label', { className: 'xlx-field' }, t('roleName'), h(Input, {
          required: true,
          value: value.displayName,
          disabled: busy,
          maxLength: 63,
          pattern: '[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N} _\\-]*',
          onChange: event => field('displayName', event.target.value),
        })),
        h(
          'label',
          { className: 'xlx-field' },
          t(user ? 'username' : 'roleCode'),
          h(Input, {
            required: true,
            value: value.name,
            disabled: busy || !draft.isNew,
            maxLength: 63,
            pattern: user ? '[a-z0-9][a-z0-9_\\-]*' : '[a-z][a-z0-9_\\-]*',
            onChange: (event) => field('name', event.target.value),
            'aria-description': identifierHint,
          }),
          h('span', { className: 'xlx-muted' }, identifierHint),
        ),
        user
          ? h(
              React.Fragment,
              null,
              h('label', { className: 'xlx-field' }, t('nickname'), h(Input, {
                value: value.nickname,
                disabled: busy,
                required: !draft.isNew,
                maxLength: 63,
                pattern: '.*\\S.*',
                placeholder: draft.isNew ? t('nicknamePlaceholder') : undefined,
                onChange: event => field('nickname', event.target.value),
              })),
              h(
                'label',
                { className: 'xlx-field' },
                t('password'),
                h(Input, {
                  type: 'password',
                  autoComplete: 'new-password',
                  value: value.password,
                  disabled: busy,
                  required: draft.isNew,
                  minLength: 6,
                  maxLength: 256,
                  onChange: (event) => field('password', event.target.value),
                }),
                h('span', { className: 'xlx-muted' }, t('passwordHint')),
              ),
              h(Checkbox, {
                label: t('enabled'),
                checked: value.enabled,
                disabled: busy,
                onChange: (checked) => field('enabled', checked),
              }),
              h(RolePicker, {
                data: roleOptions,
                load: loadRoles,
                selected: value.roles,
                labels: value.roleLabels,
                change: (roles) => setValue(previous => ({ ...previous, roles, roleLabels: {
                  ...previous.roleLabels, ...Object.fromEntries(roleOptions.items.map(role => [role.name, role.displayName])),
                } })),
                t,
                busy,
              }),
            )
          : h(
              React.Fragment,
              null,
              h(Checkbox, {
                label: t('useHarness'),
                checked: value.useHarness,
                disabled: busy,
                onChange: (checked) => field('useHarness', checked),
              }),
              h('p', { className: 'xlx-muted' }, t('adminHint')),
              h(
                'fieldset',
                { className: 'xlx-field xlx-team-grants' },
                h('legend', null, t('teamGrants')),
                value.manageAccounts && h(Checkbox, {
                  label: t('allTeamMembers'),
                  checked: allTeammates,
                  disabled: busy,
                  onChange: checked => field('teamMembers', checked ? null : teamCatalog.map(member => member.id)),
                }),
                choices.length > 0
                  ? h('div', { className: 'xlx-checks' }, choices.map(({ id, label }) => h(Checkbox, {
                      key: id,
                      label,
                      checked: allTeammates || selectedTeammates.has(id),
                      disabled: busy || allTeammates,
                      onChange: checked => field('teamMembers', checked ? [...teamGrants, id] : teamGrants.filter(grant => grant !== id)),
                    })))
                  : h('span', { className: 'xlx-muted' }, t('noTeamMembers')),
              ),
            ),
        h(
          'div',
          { className: 'xlx-actions' },
          h(Button, { variant: 'primary', type: 'submit', disabled: busy }, t(busy ? 'saving' : 'save')),
          h(Button, { variant: 'outline', disabled: busy, onClick: cancel }, t('cancel')),
        ),
      )
    }
    function ListDialog({ kind, state, t, loadList, loadRoles, clearFeedback, save, close, openStores, openKnowledge }) {
      const [draft, setDraft] = React.useState(null)
      const [search, setSearch] = React.useState('')
      const [enabled, setEnabled] = React.useState('')
      const [cursors, setCursors] = React.useState([''])
      const data = state.list
      const page = data.query.page
      const users = kind === 'users'
      const move = async (query, history) => {
        if (await loadList(kind, query)) setCursors(history)
      }
      const edit = (row) => {
        clearFeedback()
        if (users) void loadRoles({ search: '', after: '', page: 1 })
        setDraft(
          users
            ? {
                kind,
                name: row?.username ?? '',
                nickname: row?.nickname ?? '',
                enabled: row?.enabled ?? true,
                roles: row?.roles ?? [],
                roleLabels: row?.roleLabels ?? {},
                password: '',
                isNew: !row,
              }
            : {
                kind,
                name: row?.name ?? '',
                displayName: row?.displayName ?? row?.name ?? '',
                useHarness: row?.useHarness ?? true,
                manageAccounts: row?.manageAccounts ?? false,
                teamMembers: row ? row.teamMembers : [],
                isNew: !row,
              },
        )
      }
      const title = draft
        ? t(users ? (draft.isNew ? 'newUser' : 'editUser') : draft.isNew ? 'newRole' : 'editRole')
        : t(users ? 'userManagement' : 'roleManagement')
      const userList = users && !draft
      return h(
        Modal,
        {
          open: true,
          title,
          closeLabel: t('close'),
          className: draft ? 'xlx-modal xlx-edit-modal' : userList ? 'xlx-modal xlx-user-list-modal' : 'xlx-modal',
          contentClassName: 'xlx-modal-content',
          backdropBlur: false,
          onClose: () => {
            if (!state.busy) {
              if (draft) setDraft(null)
              else close()
            }
          },
        },
        h(
          'div',
          { className: userList ? 'xlx-modal-body xlx-user-list' : 'xlx-modal-body' },
          h(Feedback, { state, t }),
          draft
            ? h(Editor, {
                teamCatalog: data.teamMembers ?? [],
                key: `${draft.kind}:${draft.name}:${draft.isNew}`,
                draft,
                roleOptions: state.roleOptions,
                loadRoles,
                t,
                busy: state.busy,
                cancel: () => setDraft(null),
                save: async (value) => {
                  if (await save(value)) setDraft(null)
                },
              })
            : h(
                React.Fragment,
                null,
                h(
                  'form',
                  {
                    className: 'xlx-filters',
                    onSubmit: (event) => {
                      event.preventDefault()
                      void move({ search, enabled, after: '', page: 1 }, [''])
                    },
                  },
                  h(
                    'label',
                    { className: 'xlx-field' },
                    t(users ? 'username' : 'roleName'),
                    h(Input, {
                      value: search,
                      maxLength: 63,
                      pattern: users ? '[a-zA-Z0-9_\\-]*' : '[\\p{L}\\p{M}\\p{N} _\\-]*',
                      placeholder: t(users ? 'searchUsers' : 'searchRoles'),
                      disabled: data.loading,
                      onChange: (event) => setSearch(event.target.value),
                    }),
                  ),
                  users
                    ? h(
                        'div',
                        { className: 'xlx-field xlx-state-filter' },
                        t('status'),
                        h(
                          'div',
                          { className: 'xlx-actions', role: 'group', 'aria-label': t('status') },
                          ['', '1', '0'].map((value) =>
                            h(
                              Pill,
                              {
                                key: value,
                                active: enabled === value,
                                'aria-pressed': enabled === value,
                                disabled: data.loading,
                                onClick: () => setEnabled(value),
                              },
                              t(value === '' ? 'allStatus' : value === '1' ? 'active' : 'disabled'),
                            ),
                          ),
                        ),
                      )
                    : null,
                  h(
                    'div',
                    { className: 'xlx-actions' },
                    h(Button, { variant: 'primary', type: 'submit', disabled: data.loading,
                      icon: users ? h(IconSearchOutlineRegular, { size: 16 }) : undefined }, t('search')),
                    h(
                      Button,
                      {
                        variant: 'outline',
                        type: 'button',
                        icon: users ? h(IconRefreshOutlineRegular, { size: 16 }) : undefined,
                        disabled: data.loading,
                        onClick: () => {
                          setSearch('')
                          setEnabled('')
                          void move({ search: '', enabled: '', after: '', page: 1 }, [''])
                        },
                      },
                      t('reset'),
                    ),
                    users ? h(Button, { type: 'button', variant: 'outline', icon: h(IconPlusOutlineRegular, { size: 16 }),
                      disabled: state.busy || data.loading, onClick: () => edit(null) }, t('newUser')) : null,
                  ),
                ),
                !users && h(
                  'div',
                  { className: 'xlx-toolbar' },
                  h('span', { className: 'xlx-muted' }, t('roleHint')),
                  h(
                    Button,
                    { variant: 'outline', disabled: state.busy || data.loading, onClick: () => edit(null) },
                    t('newRole'),
                  ),
                ),
                h(Feedback, { state: data, t }),
                h(
                  'div',
                  { className: 'xlx-table-scroll', 'aria-busy': data.loading },
                  data.loading
                    ? h('div', { className: 'xlx-skeleton', 'aria-label': t('loading') })
                    : data.items.length
                      ? h(
                          'table',
                          { className: 'xlx-table', 'aria-label': t(users ? 'users' : 'roles') },
                          h(
                            'thead',
                            null,
                            h(
                              'tr',
                              null,
                              h(
                                'th',
                                { scope: 'col', className: 'xlx-name-column' },
                                t(users ? 'users' : 'roleName'),
                              ),
                              users ? h('th', { scope: 'col', className: 'xlx-status-column' }, t('status')) : null,
                              h('th', { scope: 'col' }, t(users ? 'roles' : 'permissions')),
                              h('th', { scope: 'col', className: 'xlx-store-count' }, t('storeCount')),
                              h('th', { scope: 'col', className: 'xlx-row-actions' }, t('actions')),
                            ),
                          ),
                          h(
                            'tbody',
                            null,
                            data.items.map((row) => {
                              const name = users ? row.username : row.name
                              const displayName = users ? name : row.displayName ?? name
                              const nickname = row.nickname || name
                              const current = users && name === state.summary.currentUser
                              return h(
                                'tr',
                                { key: name },
                                users
                                  ? h('td', null, h('div', { className: 'xlx-user-identity' },
                                      h('span', { className: 'xlx-user-nickname' }, nickname),
                                      (nickname !== name || current) && h('div', { className: 'xlx-user-meta xlx-muted' },
                                        nickname !== name && h('span', null, name),
                                        current && h('span', null, t('current')))))
                                  : h('td', { 'data-label': t('roleName') }, displayName,
                                      displayName !== name && h('div', { className: 'xlx-muted' }, name)),
                                users
                                  ? h(
                                      'td',
                                      { 'data-label': t('status') },
                                      h('span', { className: 'xlx-badge' }, t(row.enabled ? 'active' : 'disabled')),
                                    )
                                  : null,
                                h(
                                  'td',
                                  { 'data-label': t(users ? 'roles' : 'permissions') },
                                  users
                                    ? row.roles.map(code => row.roleLabels?.[code] ?? code).join(', ') || t('noRoles')
                                    : [row.useHarness && t('useHarness'), row.manageAccounts && t('manageAccounts')]
                                        .filter(Boolean)
                                        .join(' · ') || '—',
                                ),
                                h('td', { className: 'xlx-store-count', 'data-label': t('storeCount') }, row.storeCount),
                                h(
                                  'td',
                                  { className: 'xlx-row-actions' },
                                  h(Tooltip, { portal: true, label: t('edit') },
                                    h(Button, { size: 'sm', icon: h(IconEditOutlineRegular, { size: 16 }),
                                      disabled: state.busy, onClick: () => edit(row), 'aria-label': `${t('edit')} ${displayName}` }),
                                  ),
                                  h(Tooltip, { portal: true, label: t('storeAccess') },
                                    h(Button, { size: 'sm', icon: h(IconLinkOutlineRegular, { size: 16 }),
                                      disabled: state.busy, onClick: () => openStores({ kind, name, displayName }), 'aria-label': `${t('storeAccess')} ${displayName}` }),
                                  ),
                                  h(Tooltip, { portal: true, label: t('knowledgeAccess') },
                                    h(Button, { size: 'sm', icon: h(IconShieldOutlineRegular, { size: 16 }),
                                      disabled: state.busy, onClick: () => openKnowledge({ kind, name, displayName }), 'aria-label': `${t('knowledgeAccess')} ${displayName}` }),
                                  ),
                                ),
                              )
                            }),
                          ),
                        )
                      : h(
                          'div',
                          { className: 'xlx-empty' },
                          t(data.query.search || data.query.enabled ? 'noMatches' : 'empty'),
                        ),
                ),
                h(Pager, {
                  page,
                  data,
                  t,
                  disabled: data.loading || state.busy,
                  previous: () => move({ ...data.query, page: page - 1, after: cursors[page - 2] }, cursors),
                  next: () =>
                    move({ ...data.query, page: page + 1, after: data.next }, [...cursors.slice(0, page), data.next]),
                }),
              ),
        ),
      )
    }
    const MAX_SELECTED_STORES = 100
    const storeErrors = {
      'store-directory-disabled': 'storeDirectoryDisabled', 'store-credentials': 'storeCredentials',
      'store-directory-unavailable': 'storeDirectoryUnavailable', 'store-unavailable': 'storeUnavailable',
      'store-user-disabled': 'storeUserDisabled', 'store-user-missing': 'storeUserMissing',
      'store-role-missing': 'storeRoleMissing',
    }

    function StoreAccessDialog({ target, t, request, close, updateStoreCount }) {
      const grantPath = `${target.kind}/${encodeURIComponent(target.name)}/stores`
      const [view, setView] = React.useState('assigned')
      const [input, setInput] = React.useState('')
      const [query, setQuery] = React.useState({ search: '', cursors: [''] })
      const [selected, setSelected] = React.useState(() => new Set())
      const [page, setPage] = React.useState()
      const [busy, setBusy] = React.useState(false)
      const [feedback, setFeedback] = React.useState()
      const [revoking, setRevoking] = React.useState(null)
      const write = React.useRef(null)
      React.useEffect(() => () => write.current?.abort(), [])
      const label = error => storeErrors[error.code] ?? (error.status === 401 ? 'loginRequired' : error.status === 403 ? 'forbidden' : 'error')
      const move = (cursors, search = query.search) => setQuery({ search, cursors })
      React.useEffect(() => {
        const controller = new AbortController()
        const after = query.cursors.at(-1)
        const params = new URLSearchParams({ ...(view === 'directory' ? { search: query.search } : {}), ...(after ? { after } : {}) })
        const path = view === 'directory' ? 'store-directory' : grantPath
        void request(`${path}?${params}`, { signal: controller.signal }).then(
          data => {
            if (controller.signal.aborted) return
            if (view === 'assigned' && !data.items.length && query.cursors.length > 1) {
              setQuery({ search: '', cursors: query.cursors.slice(0, -1) })
            } else setPage({ query, view, data })
          },
          error => { if (!controller.signal.aborted) setPage({ query, view, error }) },
        )
        return () => controller.abort()
      }, [query, request, grantPath, view])
      const current = page?.query === query && page.view === view ? page : undefined
      const data = current?.data
      const switchTo = next => {
        setView(next)
        setInput('')
        setSelected(new Set())
        setFeedback(undefined)
        move([''], '')
      }
      const change = async (method, path, body) => {
        if (write.current) return
        const controller = new AbortController()
        write.current = controller
        setBusy(true)
        setFeedback(undefined)
        try {
          const result = await request(path, {
            method, signal: controller.signal,
            ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
          })
          if (controller.signal.aborted) return
          updateStoreCount(target, result.storeCount)
          if (method === 'POST') switchTo('assigned')
          else move(query.cursors)
          setRevoking(null)
          setFeedback({ message: method === 'POST' ? t('storesGranted').replace('{count}', result.changed) : t('storeRevoked') })
        } catch (error) {
          if (!controller.signal.aborted) {
            setRevoking(null)
            setFeedback({ error: t(label(error)) })
          }
        } finally {
          if (!controller.signal.aborted) setBusy(false)
          write.current = null
        }
      }
      const candidate = view === 'directory'
      const pageIds = candidate ? data?.items.map(item => item.storeId) ?? [] : []
      const allPageSelected = pageIds.length > 0 && pageIds.every(id => selected.has(id))
      const selectStores = (ids, checked) => {
        const next = new Set(selected)
        for (const id of ids) {
          if (checked) next.add(id)
          else next.delete(id)
        }
        if (next.size > MAX_SELECTED_STORES) {
          setFeedback({ error: t('storeBatchLimit') })
          return
        }
        setFeedback(undefined)
        setSelected(next)
      }
      const search = event => {
        event.preventDefault()
        setFeedback(undefined)
        move([''], input.trim())
      }
      return h(React.Fragment, null,
        h(Modal, {
          open: true, className: 'xlx-modal', contentClassName: 'xlx-modal-content', backdropBlur: false,
          title: `${t('storeAccess')} · ${target.displayName ?? target.name}`, closeLabel: t('close'),
          onClose: () => { if (!write.current) close() },
          footer: candidate ? h(React.Fragment, null,
            h('span', { className: 'xlx-muted' }, t('selectedStores').replace('{count}', selected.size)),
            h(Button, { disabled: busy, onClick: () => switchTo('assigned') }, t('cancel')),
            h(Button, { variant: 'primary', disabled: busy || !selected.size,
              onClick: () => void change('POST', grantPath, { storeIds: [...selected] }) }, t(busy ? 'saving' : 'addStores')),
          ) : undefined,
        },
        h('div', { className: 'xlx-modal-body' },
          candidate
            ? h('form', { className: 'xlx-actions xlx-store-search', onSubmit: search },
              h(Input, { 'aria-label': t('storeSearch'), placeholder: t('storeSearch'), value: input, maxLength: 100,
                onChange: event => setInput(event.target.value), disabled: busy }),
              h(Button, { type: 'submit', icon: h(IconSearchOutlineRegular, { size: 16 }), disabled: busy }, t('search')),
              h(Button, { variant: 'outline', icon: h(IconCheckOutlineRegular, { size: 16 }),
                disabled: busy || !pageIds.length, onClick: () => selectStores(pageIds, !allPageSelected),
              }, t(allPageSelected ? 'clearStorePage' : 'selectStorePage')),
            )
            : h('div', { className: 'xlx-toolbar' }, h('span', null, t(target.kind === 'users' ? 'directStores' : 'assignedStores')),
              h(Button, { icon: h(IconPlusOutlineRegular, { size: 16 }), variant: 'outline',
                disabled: busy || !data?.directoryConfigured || !data?.enabled, onClick: () => switchTo('directory') }, t('addStores')),
            ),
          !candidate && data && (!data.directoryConfigured || !data.enabled) ? h('p', { className: 'xlx-muted' },
            t(!data.directoryConfigured ? 'storeDirectoryDisabled' : 'storeUserDisabled')) : null,
          feedback ? h('p', { role: feedback.error ? 'alert' : 'status' }, feedback.error || feedback.message) : null,
          !current ? h('div', { className: 'xlx-skeleton', role: 'status', 'aria-label': t('loading') }) : null,
          current?.error ? h('div', { className: 'xlx-actions' },
            h('span', { role: 'alert' }, t(label(current.error))),
            h(Button, { onClick: () => move(query.cursors) }, t('retry')),
          ) : null,
          data?.items.length ? h('ul', { className: 'xlx-store-list', 'aria-label': t(candidate ? 'addStores' : 'assignedStores') },
            data.items.map((item, index) => h('li', { key: candidate ? `${item.storeId}:${index}` : item.storeId },
              candidate ? h(Checkbox, { label: `${item.storeName} · ${item.storeId}`, checked: selected.has(item.storeId), disabled: busy,
                onChange: checked => selectStores([item.storeId], checked),
              }) : h('span', null, item.storeName, ' · ', item.storeId),
              candidate ? null : h(Tooltip, { portal: true, label: t('revokeStore') },
                h(Button, { size: 'sm', icon: h(IconTrashOutlineRegular, { size: 16 }), disabled: busy,
                  'aria-label': `${t('revokeStore')} ${item.storeId}`, onClick: () => setRevoking(item) })),
              item.franchiseeName || item.address ? h('small', { className: 'xlx-muted' },
                [item.franchiseeName === item.storeName ? '' : item.franchiseeName, item.address].filter(Boolean).join(' · ')) : null,
            )),
          ) : data ? h('p', { className: 'xlx-muted' }, t(candidate ? 'noStoreResults' : 'noAssignedStores')) : null,
          data && (query.cursors.length > 1 || data.next) ? h('div', { className: 'xlx-actions' },
            h(Button, { size: 'sm', disabled: busy || query.cursors.length <= 1,
              onClick: () => move(query.cursors.slice(0, -1)) }, t('previousStorePage')),
            h(Button, { size: 'sm', disabled: busy || !data.next,
              onClick: () => move([...query.cursors, data.next]) }, t('nextStorePage')),
          ) : null,
        )),
        revoking ? h(Modal, { open: true, title: t('revokeStore'), closeLabel: t('close'), backdropBlur: false, tone: 'warning',
          description: `${revoking.storeName} · ${revoking.storeId}`, onClose: () => { if (!write.current) setRevoking(null) },
          footer: h(React.Fragment, null,
            h(Button, { disabled: busy, onClick: () => setRevoking(null) }, t('cancel')),
            h(Button, { disabled: busy, variant: 'primary',
              onClick: () => void change('DELETE', `${grantPath}?${new URLSearchParams({ storeId: revoking.storeId })}`) },
            t(busy ? 'saving' : 'revokeStore')),
          ),
        }) : null,
      )
    }


    function useKnowledgeRead(request, path, revision) {
      const [result, setResult] = React.useState()
      React.useEffect(() => {
        if (!path) return
        const controller = new AbortController()
        const finish = value => { if (!controller.signal.aborted) setResult({ path, revision, ...value }) }
        void request(path, { signal: controller.signal }).then(data => finish({ data }), error => finish({ error }))
        return () => controller.abort()
      }, [request, path, revision])
      return path && result?.path === path && result.revision === revision ? result : undefined
    }
    function KnowledgeDialog({ target, t, request, close }) {
      const grantPath = target.kind ? `${target.kind}/${encodeURIComponent(target.name)}/knowledge` : null
      const home = grantPath ? 'grants' : 'catalog'
      const [view, setView] = React.useState(home)
      const [page, setPage] = React.useState(1)
      const [grantPage, setGrantPage] = React.useState(1)
      const [keyword, setKeyword] = React.useState('')
      const [catalogSearch, setCatalogSearch] = React.useState('')
      const [revision, setRevision] = React.useState(0)
      const [pending, setPending] = React.useState()
      const [notice, setNotice] = React.useState()
      const [settings, setSettings] = React.useState()
      const [grant, setGrant] = React.useState()
      const [revoking, setRevoking] = React.useState()
      const formId = React.useId()
      const content = React.useRef()
      const restoreFocus = React.useRef(false)
      const write = React.useRef()
      const busy = pending !== undefined
      const catalogQuery = new URLSearchParams({ page, search: catalogSearch })
      const catalogPath = view === 'catalog' ? `knowledge?${catalogQuery}`
        : view === 'grant' && !grant?.existing ? `${grantPath}?available=1&${catalogQuery}` : null
      const catalog = useKnowledgeRead(request, catalogPath, revision)
      const grants = useKnowledgeRead(request, view === 'grants' ? `${grantPath}?page=${grantPage}` : null, revision)
      const errorLabel = error => ({
        'knowledge-credential-missing': 'knowledgeCredentialMissing',
        'knowledge-invalid-settings': 'knowledgeInvalidSettings',
        'knowledge-upstream-unavailable': 'knowledgeConnectionError',
        'knowledge-library-unavailable': 'knowledgeInactive',
        'knowledge-unconfigured': 'knowledgeNotConfigured',
      })[error.code] ?? (error.status === 401 ? 'loginRequired' : error.status === 403 ? 'forbidden' : 'error')

      React.useEffect(() => () => write.current?.abort(), [])
      React.useEffect(() => {
        if (!restoreFocus.current) return
        restoreFocus.current = false
        content.current?.focus()
      }, [view])

      const openView = next => {
        restoreFocus.current = true
        setNotice(undefined)
        setView(next)
      }
      const resetSearch = () => {
        setKeyword('')
        setCatalogSearch('')
        setPage(1)
      }
      const startSettings = () => {
        setSettings(catalog?.data?.settings ?? { baseUrl: '', tenantId: '', credentialRef: '' })
        openView('settings')
      }
      const startGrant = item => {
        if (!item) resetSearch()
        setGrant({ item, searchable: item ? Boolean(item.canSearch) : true, existing: Boolean(item) })
        openView('grant')
      }
      const save = async (method, endpoint, body, next = view) => {
        if (write.current) return
        const controller = new AbortController()
        write.current = controller
        setPending(endpoint)
        setNotice(undefined)
        try {
          const result = await request(endpoint, { method, signal: controller.signal,
            ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
          if (controller.signal.aborted) return
          setRevoking(undefined)
          setRevision(value => value + 1)
          if (next !== view) openView(next)
          setNotice({ text: result.synced === undefined ? t('knowledgeSaved') : t('knowledgeSynced').replace('{count}', result.synced) })
        } catch (error) {
          if (!controller.signal.aborted) setNotice({ error: errorLabel(error) })
        } finally {
          write.current = undefined
          if (!controller.signal.aborted) setPending(undefined)
        }
      }

      const status = key => h('span', { className: 'xlx-badge' }, t(key))
      const empty = label => h('div', { className: 'xlx-knowledge-empty' },
        h(IconFolderOpenOutlineRegular, { size: 24, 'aria-hidden': true }),
        h('p', null, t(label)),
      )
      const loading = h('div', { className: 'xlx-skeleton', role: 'status', 'aria-label': t('loading') })
      const feedback = (error, text) => h('p', { className: 'xlx-knowledge-notice', role: error ? 'alert' : 'status' },
        error ? t(error) : text)
      const iconAction = (label, name, Icon, action, disabled = busy) => h(
        Tooltip, { portal: true, label: t(label) },
        h(Button, { size: 'sm', icon: h(Icon, { size: 16 }), disabled, onClick: action, 'aria-label': `${t(label)} ${name}` }),
      )
      const pager = (current, canNext, goBack, goNext) => (canNext || current > 1) && h('div', { className: 'xlx-knowledge-pager' },
        h('span', null, t('knowledgePage').replace('{page}', current)),
        h(Button, { size: 'sm', disabled: busy || current <= 1, onClick: goBack }, t('previousStorePage')),
        h(Button, { size: 'sm', disabled: busy || !canNext, onClick: goNext }, t('nextStorePage')),
      )
      const searchForm = (value, update, label, submit, reset) => h('form', {
        className: 'xlx-knowledge-search', onSubmit: event => { event.preventDefault(); submit() },
      },
      h(Input, { value, onChange: event => update(event.target.value), 'aria-label': t(label), placeholder: t(label),
        maxLength: 100, disabled: busy }),
      h(Button, { type: 'submit', variant: 'outline', icon: h(IconSearchOutlineRegular, { size: 16 }), disabled: busy }, t('search')),
      reset && h(Button, { type: 'button', icon: h(IconRefreshOutlineRegular, { size: 16 }), disabled: busy,
        onClick: reset }, t('reset')))
      const librarySearch = searchForm(keyword, setKeyword, 'knowledgeNameSearch', () => {
        setPage(1)
        setCatalogSearch(keyword.trim())
      }, resetSearch)
      const catalogPage = data => pager(page, data?.hasMore && page < 50, () => setPage(page - 1), () => setPage(page + 1))
      const settingsButton = disabled => h(Button, { variant: 'outline', disabled,
        icon: h(IconSettingsOutlineRegular, { size: 16 }), onClick: startSettings }, t('knowledgeSettings'))
      const catalogBody = () => {
        const data = catalog?.data
        return h(React.Fragment, null,
          h('div', { className: 'xlx-knowledge-controls' }, librarySearch,
            h('div', { className: 'xlx-actions' },
              settingsButton(busy || !data),
              h(Button, { variant: 'primary', icon: h(IconRefreshOutlineRegular, { size: 16 }), disabled: busy || !data?.settings,
                onClick: () => void save('POST', 'knowledge/sync') },
              t(pending === 'knowledge/sync' ? 'knowledgeSyncing' : 'syncKnowledge')))),
          !catalog ? loading : catalog.error ? feedback(errorLabel(catalog.error))
            : data.items.length ? h('ul', { className: 'xlx-knowledge-list', 'aria-label': t('knowledge') }, data.items.map(row =>
              h('li', { key: row.id },
                h('div', { className: 'xlx-knowledge-row-name' }, row.name),
                !row.active && status('knowledgeInactive'),
              )))
              : empty(!data.settings ? 'knowledgeNotConfigured' : catalogSearch ? 'knowledgeNoMatches' : 'noKnowledge'),
          catalogPage(data),
        )
      }
      const grantsBody = () => {
        const data = grants?.data
        return h(React.Fragment, null,
          h('div', { className: 'xlx-knowledge-controls' },
            h(Button, { variant: 'primary', icon: h(IconPlusOutlineRegular, { size: 16 }), disabled: busy,
              onClick: () => startGrant() }, t('grantKnowledge'))),
          !grants ? loading : grants.error ? feedback(errorLabel(grants.error))
            : data.items.length ? h('ul', { className: 'xlx-knowledge-list', 'aria-label': t('knowledgeAccess') }, data.items.map(row =>
              h('li', { key: row.id },
                h('div', { className: 'xlx-knowledge-row-name' }, row.name),
                h('div', { className: 'xlx-knowledge-item-actions' },
                  status(!row.active ? 'knowledgeInactive' : row.canSearch ? 'knowledgeReadSearch' : 'knowledgeReadOnly'),
                  iconAction('knowledgeEditGrant', row.name, IconEditOutlineRegular, () => startGrant(row), busy || !row.active),
                  iconAction('revokeStore', row.name, IconTrashOutlineRegular, () => setRevoking(row))),
              )))
              : empty('knowledgeNoGrants'),
          pager(grantPage, data?.hasMore && grantPage < 50, () => setGrantPage(grantPage - 1), () => setGrantPage(grantPage + 1)),
        )
      }
      const grantBody = () => {
        const data = catalog?.data
        const options = data?.items
        return h(React.Fragment, null,
          !grant.existing && h(React.Fragment, null, librarySearch,
            !catalog ? loading : catalog.error ? feedback(errorLabel(catalog.error))
              : options.length ? h('ul', { className: 'xlx-knowledge-list', 'aria-label': t('chooseKnowledge') }, options.map(row =>
                h('li', { className: 'xlx-knowledge-candidate', key: row.id },
                  h('label', { className: 'xlx-knowledge-choice' },
                    h('input', { type: 'radio', name: formId, checked: grant.item?.id === row.id, disabled: busy,
                      onChange: () => setGrant({ ...grant, item: row }) }),
                    h('span', null, row.name),
                  ),
                )))
                : empty(catalogSearch ? 'knowledgeNoMatches' : 'knowledgeNoGrantOptions'),
            catalogPage(data)),
          grant.item && h('div', { className: 'xlx-knowledge-current' },
            h('div', { className: 'xlx-knowledge-row-meta' }, t('knowledgeSelection')),
            h('div', { className: 'xlx-knowledge-row-name' }, grant.item.name),
            h(SegmentedControl, { id: `${formId}-grant`, label: t('permissions'), value: grant.searchable ? 'search' : 'read', disabled: busy,
              options: [{ value: 'read', label: t('knowledgeReadOnly') }, { value: 'search', label: t('knowledgeReadSearch') }],
              onChange: value => setGrant({ ...grant, searchable: value === 'search' }) }),
          ),
        )
      }
      const settingsBody = () => h('form', { id: formId, className: 'xlx-knowledge-form',
        onSubmit: event => { event.preventDefault(); void save('PUT', 'knowledge', settings, home) } },
      ...[['baseUrl', 'weknoraUrl'], ['tenantId', 'weknoraTenant'], ['credentialRef', 'weknoraCredential']].map(([key, label]) =>
        h('label', { className: 'xlx-field', key }, t(label),
          h(Input, { value: settings[key], onChange: event => setSettings({ ...settings, [key]: event.target.value }), disabled: busy }))))
      const footerAction = (() => {
        if (view === 'settings') return h(Button, { type: 'submit', form: formId, variant: 'primary',
          disabled: busy || !settings.baseUrl.trim() || !settings.credentialRef.trim() }, t(busy ? 'saving' : 'save'))
        if (view === 'grant') return h(Button, { variant: 'primary', disabled: busy || !grant.item,
          onClick: () => void save('PUT', grantPath, { libraryId: grant.item.id, canSearch: grant.searchable }, home) },
        t(busy ? 'saving' : grant.existing ? 'save' : 'grantKnowledge'))
      })()
      const titles = { catalog: t('knowledge'), settings: t('weknora'), grants: `${t('knowledgeAccess')} · ${target.displayName}`,
        grant: t(grant?.existing ? 'knowledgeEditGrant' : 'grantKnowledge') }
      return h(React.Fragment, null,
        h(Modal, {
          open: true, className: view === home ? 'xlx-modal xlx-knowledge-modal' : 'xlx-modal xlx-knowledge-editor',
          contentClassName: 'xlx-modal-content', backdropBlur: false, title: titles[view], closeLabel: t(view === home ? 'close' : 'back'),
          onClose: () => {
            if (busy || revoking) return
            if (view === home) close()
            else openView(home)
          },
          footer: footerAction && h(React.Fragment, null,
            h(Button, { disabled: busy, onClick: () => openView(home) }, t('cancel')), footerAction),
        }, h('div', { className: 'xlx-modal-body xlx-knowledge-body', ref: content, tabIndex: -1 },
          notice && !revoking && feedback(notice.error, notice.text),
          ({ catalog: catalogBody, settings: settingsBody, grants: grantsBody, grant: grantBody })[view](),
        )),
        revoking && h(Modal, { open: true, title: t('revokeStore'), description: revoking.name, closeLabel: t('close'),
          tone: 'warning', backdropBlur: false,
          onClose: () => { if (!busy) { setRevoking(undefined); setNotice(undefined) } },
          footer: h(React.Fragment, null,
            h(Button, { disabled: busy, onClick: () => { setRevoking(undefined); setNotice(undefined) } }, t('cancel')),
            h(Button, { variant: 'primary', disabled: busy, onClick: () => void save('DELETE',
              `${grantPath}?${new URLSearchParams({ libraryId: revoking.id })}`) }, t(busy ? 'saving' : 'revokeStore'))) },
        notice?.error ? feedback(notice.error) : null),
      )
    }
    function PermissionsContent({ t, useSnapshot, refresh, loadList, loadRoles, clearFeedback, save, logout, renderSlot, request, updateStoreCount }) {
      const state = useSnapshot((value) => value)
      const [dialog, setDialog] = React.useState(null)
      const [storeTarget, setStoreTarget] = React.useState(null)
      const [knowledgeTarget, setKnowledgeTarget] = React.useState(null)
      const open = (kind) => {
        clearFeedback()
        setDialog(kind)
        void loadList(kind, { search: '', enabled: '', after: '', page: 1 })
      }
      return h(
        'div',
        { className: 'xlx-users' },
        h(
          'header',
          { className: 'xlx-toolbar' },
          h('div', null, h('h1', null, t('nav')), h('p', { className: 'xlx-muted' }, t('description'))),
          h(Button, { onClick: logout, disabled: state.busy }, t('logout')),
        ),
        !dialog ? h(Feedback, { state, t, retry: refresh }) : null,
        state.loading && !state.summary
          ? h('div', { className: 'xlx-skeleton', 'aria-label': t('loading'), 'aria-busy': true })
          : null,
        state.summary
          ? ['users', 'roles'].map((kind) =>
              h(
                'section',
                { key: kind, className: 'xlx-summary xlx-toolbar' },
                h(
                  'div',
                  null,
                  h('h2', null, t(kind === 'users' ? 'userManagement' : 'roleManagement')),
                  h('p', { className: 'xlx-muted' }, t(kind === 'users' ? 'isolation' : 'roleHint')),
                  h(
                    'span',
                    { className: 'xlx-count' },
                    t(kind === 'users' ? 'userCount' : 'roleCount').replace('{count}', state.summary[kind]),
                  ),
                ),
                h(
                  Button,
                  { variant: 'outline', disabled: state.busy, onClick: () => open(kind) },
                  t(kind === 'users' ? 'viewUsers' : 'viewRoles'),
                ),
              ),
            )
          : null,
        state.summary ? renderSlot(SECTIONS, {}) : null,
        state.summary ? h('section', { className: 'xlx-summary xlx-toolbar' },
          h('h2', null, t('knowledge')),
          h(Button, { variant: 'outline', icon: h(IconFolderOpenOutlineRegular, { size: 16 }), onClick: () => setKnowledgeTarget({}) }, t('manageKnowledge'))) : null,
        dialog
          ? h(ListDialog, {
              key: dialog,
              kind: dialog,
              state,
              t,
              loadList,
              loadRoles,
              clearFeedback,
              save,
              openStores: setStoreTarget,
              openKnowledge: setKnowledgeTarget,
              close: () => setDialog(null),
            })
          : null,
        storeTarget ? h(StoreAccessDialog, { target: storeTarget, t, request, updateStoreCount, close: () => setStoreTarget(null) }) : null,
        knowledgeTarget ? h(KnowledgeDialog, { target: knowledgeTarget, t, request, close: () => setKnowledgeTarget(null) }) : null,
      )
    }
    const OAUTH_NS = 'xlxAuth.oauth'
    const oauthZh = {
      save: '保存',
      saving: '保存中…',
      retry: '重试',
      error: '无法完成 OAuth 配置操作，请重试',
      loading: '正在加载 OAuth 配置',
      forbidden: '只有项目管理员可以管理 OAuth 配置',
      loginRequired: '登录已失效，请重新登录',
      login: '重新登录',
      close: '关闭',
      mcpTitle: 'OAuth 授权',
      mcpHint: '使用当前 DSH 账号登录并确认 MCP 客户端授权。',
      mcpConfigure: '配置 MCP',
      mcpEnable: '启用 MCP',
      mcpResource: 'MCP 资源地址',
      mcpInvalid: '请输入以 /mcp 结尾的 HTTPS 地址或本机 HTTP 地址。',
      mcpChanged: '配置已被修改，请重新加载后再保存。',
      mcpEndpointMissing: '当前 DSH 服务尚未加载 MCP 配置接口，请重启 DSH 后重试。',
      mcpSaved: '配置已保存并生效。',
    }
    const oauthEn = {
      save: 'Save',
      saving: 'Saving…',
      retry: 'Retry',
      error: 'Could not complete the OAuth settings request. Please retry.',
      loading: 'Loading OAuth settings',
      forbidden: 'Only project administrators can manage OAuth settings.',
      loginRequired: 'Your login has expired. Please sign in again.',
      login: 'Sign in again',
      close: 'Close',
      mcpTitle: 'OAuth authorization',
      mcpHint: 'Use your DSH account to sign in and approve access for MCP clients.',
      mcpConfigure: 'Configure MCP',
      mcpEnable: 'Enable MCP',
      mcpResource: 'MCP resource URL',
      mcpInvalid: 'Enter an HTTPS or loopback HTTP URL ending in /mcp.',
      mcpChanged: 'The settings changed. Reload them before saving.',
      mcpEndpointMissing: 'The running DSH service has not loaded MCP settings. Restart DSH and retry.',
      mcpSaved: 'Settings saved and active.',
    }
    const oauthStyles = `
      .xlx-oauth-modal{width:min(620px,100%);max-height:100%}
      .xlx-oauth-modal-content{min-height:0;overflow:auto}
      .xlx-oauth-modal-body,.xlx-oauth-editor{display:grid;gap:20px;min-width:0;font-size:13px;color:var(--dsw-alias-label-primary)}
      .xlx-oauth-field{display:grid;gap:8px;min-width:0}
      .xlx-oauth-status{line-height:1.6;overflow-wrap:anywhere}
      @media(pointer:coarse){.xlx-oauth-modal-body input{font-size:16px}}
    `
    function OAuthFeedback({ error, t, retry }) {
      return h(
        'div',
        { className: 'xlx-oauth-status', role: 'status', 'aria-live': 'polite' },
        t(error),
        ' ',
        error === 'loginRequired'
          ? h('a', { href: '/_xlx/login' }, t('login'))
          : retry && error !== 'forbidden'
            ? h(Button, { size: 'sm', onClick: retry }, t('retry'))
            : null,
      )
    }

    function McpSettingsDialog({ t, request, errorKey, close }) {
      const formId = React.useId()
      const [draft, setDraft] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [saving, setSaving] = React.useState(false)
      const [saved, setSaved] = React.useState(false)
      const [reload, setReload] = React.useState(0)
      const setSettings = (settings) => {
        const resource = new URL('/mcp', location.origin)
        if (resource.protocol === 'http:' && resource.hostname === '127.0.0.1') resource.hostname = 'localhost'
        setDraft({ ...settings, resource: settings.resource || resource.href })
      }
      React.useEffect(() => {
        let active = true
        request().then(
          (settings) => {
            if (active) setSettings(settings)
          },
          (failure) => {
            if (active) setError(errorKey(failure))
          },
        )
        return () => {
          active = false
        }
      }, [request, reload])
      const retry = () => {
        setDraft(null)
        setError(null)
        setSaved(false)
        setReload((value) => value + 1)
      }
      const change = (key, value) => {
        setDraft((previous) => ({ ...previous, [key]: value }))
        setSaved(false)
        if (error !== 'mcpChanged') setError(null)
      }
      const submit = async (event) => {
        event.preventDefault()
        if (saving || error === 'mcpChanged') return
        setSaving(true)
        setSaved(false)
        setError(null)
        try {
          const { enabled, resource, revision } = draft
          setSettings(
            await request({
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ enabled, resource: resource.trim(), revision }),
            }),
          )
          setSaved(true)
        } catch (failure) {
          setError(errorKey(failure))
        } finally {
          setSaving(false)
        }
      }
      return h(
        Modal,
        {
          open: true,
          title: t('mcpTitle'),
          closeLabel: t('close'),
          className: 'xlx-oauth-modal',
          contentClassName: 'xlx-oauth-modal-content',
          backdropBlur: false,
          onClose: () => {
            if (!saving) close()
          },
          footer: draft
            ? h(
                React.Fragment,
                null,
                h(Button, { type: 'button', variant: 'outline', onClick: close, disabled: saving }, t('close')),
                h(
                  Button,
                  { type: 'submit', form: formId, variant: 'primary', disabled: saving || error === 'mcpChanged' },
                  t(saving ? 'saving' : 'save'),
                ),
              )
            : undefined,
        },
        h(
          'div',
          { className: 'xlx-oauth-modal-body' },
          error
            ? h(OAuthFeedback, { error, t, retry: !draft || error === 'mcpChanged' ? retry : undefined })
            : null,
          saved ? h('div', { role: 'status' }, t('mcpSaved')) : null,
          !draft && !error ? h('div', { role: 'status' }, t('loading')) : null,
          draft
            ? h(
                'form',
                { id: formId, className: 'xlx-oauth-editor', onSubmit: submit },
                h(Checkbox, {
                  label: t('mcpEnable'),
                  checked: draft.enabled,
                  disabled: saving,
                  onChange: (value) => change('enabled', value),
                }),
                draft.enabled
                  ? h(
                      'label',
                      { className: 'xlx-oauth-field' },
                      t('mcpResource'),
                      h(Input, {
                        type: 'url',
                        value: draft.resource,
                        disabled: saving,
                        required: true,
                        maxLength: 512,
                        onChange: (event) => change('resource', event.target.value),
                      }),
                    )
                  : null,
              )
            : null,
        ),
      )
    }
    function OAuthSection({ t, request, errorKey }) {
      const [open, setOpen] = React.useState(false)
      return h(
        'section',
        { className: 'xlx-summary xlx-toolbar' },
        h('div', null, h('h2', null, t('mcpTitle')), h('p', { className: 'xlx-muted' }, t('mcpHint'))),
        h(Button, { variant: 'outline', onClick: () => setOpen(true) }, t('mcpConfigure')),
        open ? h(McpSettingsDialog, { t, request, errorKey, close: () => setOpen(false) }) : null,
      )
    }
    function installOAuthSection(ctx) {
      ctx.effect(() => ctx.locale.register(OAUTH_NS, { zh: oauthZh, en: oauthEn }), 'xlx-auth: OAuth settings copy')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.textContent = oauthStyles
        document.head.append(style)
        return () => style.remove()
      }, 'xlx-auth: OAuth settings styles')
      const abort = new AbortController()
      ctx.effect(() => () => abort.abort(), 'xlx-auth: OAuth settings requests')
      const request = async (init) => {
        const response = await fetch('/_xlx_oauth/settings', { ...init, signal: abort.signal, credentials: 'same-origin' })
        if (!response.ok) {
          const body = await response.json().catch(() => null)
          throw { status: response.status, code: body?.error }
        }
        return response.json()
      }
      const errorKey = ({ status, code }) => {
        if (status === 401) return 'loginRequired'
        if (status === 403) return 'forbidden'
        if (status === 404) return 'mcpEndpointMissing'
        if (code === 'mcp-settings-changed') return 'mcpChanged'
        if (code === 'invalid-mcp-settings') return 'mcpInvalid'
        return 'error'
      }
      ctx.slots.inject(SECTIONS, () =>
        ctx.slots.register(
          { name: SECTIONS, id: 'xlx-auth-oauth', locale: OAUTH_NS, inject: () => ({ request, errorKey }) },
          OAuthSection,
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'xlx-auth: permissions copy')
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = styles
          document.head.append(style)
          return () => style.remove()
        }, 'xlx-auth: permissions styles')
        const emptyList = () => ({
          items: [],
          total: 0,
          next: null,
          query: { search: '', enabled: '', after: '', page: 1 },
          requested: { search: '', enabled: '', after: '', page: 1 },
          loading: false,
          error: null,
        })
        let state = {
          summary: null,
          loading: true,
          busy: false,
          error: null,
          saved: false,
          list: emptyList(),
          roleOptions: emptyList(),
        }
        const generations = { list: 0, roleOptions: 0 }
        const listeners = new Set()
        const abort = new AbortController()
        const snapshot = {
          getSnapshot: () => state,
          subscribe: (listener) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
        }
        const publish = (patch) => {
          if (!abort.signal.aborted) {
            state = { ...state, ...patch }
            for (const listener of listeners) listener()
          }
        }
        const request = async (path, init) => {
          const signal = init?.signal ? AbortSignal.any([init.signal, abort.signal]) : abort.signal
          const response = await fetch(`/_xlx/${path}`, { ...init, signal, credentials: 'same-origin' })
          const body = await response.json()
          if (!response.ok) throw { status: response.status, code: body.error }
          return body
        }
        const errorKey = (error) =>
          error.status === 401
            ? 'loginRequired'
            : error.status === 403
              ? 'forbidden'
              : error.code === 'last-administrator'
                ? 'lastAdmin'
                : error.code === 'duplicate-role'
                  ? 'duplicateRole'
                  : error.code === 'unknown-role'
                    ? 'unknownRole'
                    : error.code === 'invalid-query'
                      ? 'queryError'
                      : error.status === 400
                        ? 'invalid'
                        : 'error'
        const report = (error) => publish({ error: errorKey(error), loading: false, busy: false })
        const refresh = async () => {
          publish({ loading: true, error: null })
          try {
            publish({ summary: await request('summary'), loading: false })
          } catch (error) {
            publish({ error: errorKey(error), loading: false })
          }
        }
        const load = async (target, kind, query) => {
          const generation = ++generations[target]
          const previous = state[target].kind === kind ? state[target] : emptyList()
          publish({ [target]: { ...previous, kind, requested: query, loading: true, error: null } })
          const params = new URLSearchParams({
            search: query.search,
            after: query.after,
            enabled: query.enabled ?? '',
            limit: '10',
          })
          try {
            const result = await request(`${kind}?${params}`)
            if (generation !== generations[target] || abort.signal.aborted) return false
            publish({ [target]: { ...result, kind, query, requested: query, loading: false, error: null } })
            return true
          } catch (error) {
            if (generation === generations[target])
              publish({ [target]: { ...state[target], loading: false, error: errorKey(error) } })
            return false
          }
        }
        const loadList = (kind, query) => load('list', kind, query)
        const loadRoles = (query) => load('roleOptions', 'roles', query)
        const updateStoreCount = ({ kind, name }, storeCount) => {
          const list = state.list
          if (list.kind !== kind) return
          publish({ list: { ...list, items: list.items.map(row => (kind === 'users' ? row.username : row.name) === name ? { ...row, storeCount } : row) } })
        }
        const clearFeedback = () => publish({ error: null, saved: false })
        const save = async (value) => {
          if (state.busy) return false
          publish({ busy: true, error: null, saved: false })
          const body =
            value.kind === 'users'
              ? {
                  enabled: value.enabled,
                  roles: value.roles,
                  ...(value.password ? { password: value.password } : {}),
                  ...(value.nickname.trim() ? { nickname: value.nickname.trim() } : {}),
                }
              : { displayName: value.displayName.trim(), create: value.isNew, useHarness: value.useHarness, manageAccounts: value.manageAccounts, teamMembers: value.teamMembers }
          try {
            await request(`${value.kind}/${encodeURIComponent(value.name)}`, {
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            })
            publish({ saved: true })
            await refresh()
            await loadList(value.kind, state.list.query)
            publish({ busy: false })
            return true
          } catch (error) {
            report(error)
            return false
          }
        }
        const logout = async () => {
          publish({ busy: true })
          try {
            await request('logout', { method: 'POST' })
            location.assign('/_xlx/login')
          } catch (error) {
            report(error)
          }
        }
        ctx.effect(() => {
          void refresh()
          return () => {
            abort.abort()
            listeners.clear()
          }
        }, 'xlx-auth: permissions data')
        ctx.slots.inject('main', function* () {
          yield ctx.slots.register(
            {
              name: 'main',
              key: PANEL_ID,
              locale: NS,
              children: { [SECTIONS]: { kind: 'list', scope: 'root' } },
              inject: () => ({ hooks: { snapshot }, refresh, loadList, loadRoles, clearFeedback, save, logout, request, updateStoreCount }),
            },
            (props) => h('div', { className: 'xlx-permissions-panel' }, h(PermissionsContent, props)),
          )
          yield ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 6,
                label: () => ctx.locale.bind(NS)('nav'),
                locale: NS,
              },
              ({ size }) => h(IconShieldOutlineRegular, { size }),
            ),
          )
        })
        installOAuthSection(ctx)
      },
    }
  },
})
