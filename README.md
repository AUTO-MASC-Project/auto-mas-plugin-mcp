# @auto-mas/auto-mas-plugin-mcp

让 AI 助手通过 MCP 使用 MASuzuran。它用一个登录账号的访问令牌连接，能做的事与这个账号登录网页后完全相同：2 级账号只能操作授权给它的游戏账号，4 级及以上可以使用全部功能。权限由宿主判断，不需要在插件里另外授予。

## 连接

1. 用要交给 Agent 的登录账号打开「访问令牌」页签发令牌。需要 2 级及以上，令牌只显示一次。建议给 Agent 单独建一个账号，按需要设置等级。
2. 在支持 Streamable HTTP 的 MCP 客户端里填写地址和请求头。本机默认地址为 `http://127.0.0.1:5141/mcp`，请求头为 `Authorization: Bearer <令牌>`。
3. 跨设备使用时请配置 HTTPS，局域网 HTTP 会明文传输令牌。

`MAS_TOKEN` 不属于任何登录账号，不能用来连接。修改等级、授权或撤销令牌后，下一次调用立即按新状态处理。

**连接前请了解：**

- Agent 读到的账号名称、设置和日志会发送给对应的 AI 服务商。
- 日志、通知和网页里的文字可能诱导 Agent 做没有要求的事。只连接可信的客户端。
- 3 级账号能操作所有游戏账号、队列和设备。
- 4 级及以上等于交出运行 MASuzuran 的 Windows 账号：安装的插件和前后脚本不受隔离，还能修改其他登录账号的权限。

## 确认和记录

不可恢复或影响主机的操作第一次调用不会执行，而是返回操作、对象、后果和 `confirmation` 确认码。Agent 应先向用户说明，得到同意后用相同的参数带上确认码再调用。确认码 5 分钟内有效，只能用一次，改动参数后失效。它用来避免误操作，Agent 仍可能不问用户就确认，不要当作安全保障。

签发令牌等必须本人完成的操作不能通过 MCP 使用。执行过的操作和被拒绝的请求记在控制台的「操作记录」里。

## 浏览和编辑控制台

1. `ui_catalog` 列出当前账号能打开的页面、能用的查询、操作和下载，以及可以操作的游戏账号。传 `search` 按 ID、名称或说明查找，返回说明、参数和影响。插件启停或权限变化后重新列举工具与目录。
2. `ui_page` 接收站内 `path`。按页面链接和表格行的 ID 打开详情页，读取字段、标签、按钮和确认提示。动态路由随实际记录解析。
3. `ui_form` 读取当前值，传 `values` 可预览局部修改。查看 `fields` 的显隐、选项、`sourceResult` 和 `issues`。多张表单通过 `action` 或从 0 开始的 `componentIndex` 选择。设置 `refresh: true` 可刷新选项。
4. `ui_submit_form` 用相同参数提交。可见字段与已存值合并，页面固定参数不能覆盖。省略密码保留原值，清除已保存密码需显式传 `clearSecrets` 字段名列表。标注 `acceptsJson` 的字段接受完整 JSON 值，`schema-form` 用完整的 `values.config`。保存后按返回的 `successHref` 或 ID 回读。
5. 自定义页面还可用 `ui_query`、`ui_action` 传 `{ "id": "操作名", "input": { ... } }` 调用同一个操作。原始操作按前端实际请求提交完整参数，没有表单工具的自动合并、预览和版本检查。成功写入后宿主通知控制台刷新。未保存的浏览器草稿仍在原窗口内。

例如，先在 `/scripts/new` 选择专项，再打开 `/scripts/new/{adapter}`。更新托管用 `/scripts/{id}/edit`，新增账号用 `/scripts/{id}/accounts/new`。只修改已有账号的备注时，先后向 `ui_form` 和 `ui_submit_form` 传入以下参数，替换路径中的两个 ID。

```json
{
  "path": "/scripts/{scriptId}/accounts/{accountId}/edit",
  "values": { "note": "周末使用" }
}
```

MAA 的 CLI 任务可用 `ui_query` 查询 `maa.task.settings`，传入 `scriptId` 和可选的 `accountId`。在已读的 `taskSettings` 上修改，按完整对象提交这个字段，保留其他任务。原生模式中的 MAA 窗口仍由桌面程序提供。

## 专用编辑器

`editor_open` 读取 `values`、上下文、填写提示和版本。将要修改的字段放在 `values` 内，使用相同的 `kind` 和 `id` 调用 `editor_save`。更新时回传 `revision`。若当前值已变，重新打开并核对后再改。对象按键递归合并，数组整体替换。只有确实要重写整个配置时才用 `replace: true`。

| kind | 用途 | ID 和参数 |
| --- | --- | --- |
| `queue` | 调度队列 | 新建省略 ID。可编辑队列项、星期、时刻、间隔、计划、执行位置、前后脚本及扩展字段。 |
| `plan` | 计划 | 新建省略 ID，传名称和专项。支持周期、每日覆盖和指定日期，保存后用 `plans.preview` 查询效果。 |
| `plugin` | 当前插件配置 | 传插件 ID，按公开的 `context.schema` 修改 `values.config`。切换配置后重新读取。 |
| `rules` | 通知中心推送规则 | 无需 ID。可修改种类、渠道阈值和逐项覆盖。保存规则不会发送测试通知。 |

## 常用工具

只在当前账号能用时列出。

| 工具 | 用途 |
| --- | --- |
| `list_my_accounts`、`run_my_account` | 只能操作部分游戏账号的登录账号：查看自己的游戏账号，立即运行其中一个 |
| `list_scripts`、`run_script` | 列出和启动托管 |
| `list_queues`、`run_queue` | 列出和启动调度队列 |
| `list_active_runs`、`stop_run` | 查看和停止正在运行的任务 |
| `list_history`、`get_run_logs` | 查看运行结果和日志 |
| `ui_download` | 取得备份、通知附件等文件。图片直接显示，1 MiB 以内的文件附在结果里，更大的请到网页下载 |

## 自定义节点与工作流

启用工作流插件。工具箱和连接检查由工作流插件的 `workflows.toolbox` 查询提供。工作流列表、详情和运行操作也可以直接用 `workflows.*` 查询或操作访问。

| 工具 | 用法 |
| --- | --- |
| `blockly_toolbox` | 传 `kind` 为 `node` 或 `workflow`。按 `search` 搜索分类、类型、节点或选项，读取可拼接的 `template`、字段、插槽和完整 `example`。 |
| `blockly_list` | 按 `kind` 列出节点草稿及发布版本，或工作流列表。 |
| `blockly_open` | 传 `kind` 和 `id` 读取画布及版本。大画布可用 `outline: true` 查看连接关系，或传 `blockId` 检查单个积木。 |
| `blockly_preview` | 在副本上应用修改并检查连接，不会写入。工作流返回编译出的程序；节点返回节点程序，并用 `input` 试运行一次，给出输出、日志和节点自己报的错误。 |
| `blockly_save` | 新建时传 `kind`、`name` 和 `workspace` 或 `edits`。修改时传 `id`、`revision` 和改动。节点可存未完成草稿，工作流保存时还会校验引用和运行设置。新工作流默认停用。 |
| `blockly_publish` | 传已保存节点的 `id` 和 `revision` 发布版本。查询 `workflows.nodes.published` 查看各版本端口。 |

例如，先向 `blockly_preview` 传入以下参数，确认程序后向 `blockly_save` 提交同一组参数。

```json
{
  "kind": "workflow",
  "name": "手动记一条日志",
  "edits": [
    { "op": "insert", "block": { "type": "mas_wf_start_manual", "id": "start" } },
    { "op": "insert", "parentId": "start", "block": { "type": "mas_wf_log", "id": "log" } },
    { "op": "insert", "parentId": "log", "input": "VALUE", "block": { "type": "text", "id": "message", "fields": { "TEXT": "开始检查" } } }
  ]
}
```

随后用返回的工作流 ID 和版本提交局部修改。只改文字不需要重发整张画布。

```json
{
  "kind": "workflow",
  "id": "替换为工作流ID",
  "revision": 1,
  "edits": [{ "op": "update", "id": "message", "fields": { "TEXT": "检查完成" } }]
}
```

- `insert` 和 `move` 省略 `parentId` 时放在画布顶层，可指定 `x`、`y`。指定父块后，默认插在下一条语句位置，传 `input` 则接入指定插槽。已占用的插槽需先移走原块或用 `replace` 替换。移动和删除默认接回后续语句，`stack: true` 则带走整串。`orphans` 列出未接入开始积木的顶层块。
- `update` 可更改字段、折叠状态和顶层位置，工作流开始块和语句还支持 `enabled`。画布中的积木 ID 和保存记录的 ID 各自独立。修改遇到版本冲突时重新打开，核对他人的修改再提交。
- 用 `ui_query` 查询 `workflows.sources` 获取当前托管、账号、队列、插件节点、触发器和运行限制。调用发布节点或插件节点时保留模板的 `extraState`。切换节点版本或插件变体时，使用对应模板并核对输入连接。
- 显式传入的 `workspace` 会替换整张画布。`variables`、`masInitials` 和节点的 `inputs`、`outputs` 各自整体替换，工作流的 `options` 按键合并。预览不会启动任务。需要运行时，用 `ui_action` 调用 `workflows.start`，用返回的运行 ID 查询 `workflows.run`。

## 本地开发

需要 Node.js 24+，以及提供能力清单和访问令牌的 Runtime 与插件 SDK（Runtime 0.16.0、SDK 0.6.0 及之后的兼容版本）。Runtime 过旧时插件会提示更新。在 MASuzuran 源码树中开发时，将本仓检出到 `external/plugin-mcp`，先在主仓安装工作区依赖并运行 `node packages/plugin-sdk/build.mjs`。独立检出时须另行提供兼容的 SDK peer，确保可解析 `@auto-mas/plugin-sdk/server/fields`。

在本仓运行 `corepack yarn install --immutable`、`corepack yarn typecheck` 和 `corepack yarn build`。将本仓作为 `mcp` 的官方开发工作区登记到 MASuzuran。

源码取自 [AUTO-MAS-Cordis-MCP](https://github.com/AUTO-MAS-Project/AUTO-MAS-Cordis-MCP/tree/355bff4f9d8716a90d68d714409798d2c19de23e/plugins/mcp)，本仓独立维护。
