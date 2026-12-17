# @auto-mas/auto-mas-plugin-mcp

启用插件后，使用支持 Streamable HTTP 的 MCP 客户端连接宿主的 `/mcp`。例如本机默认地址为 `http://127.0.0.1:5141/mcp`。沿用宿主登录和来源校验。设置了 `MAS_TOKEN` 时，客户端可使用 `Authorization: Bearer <令牌>`。

**仅管理员可用。** 连接后能调用控制台已登记的查询和操作，包括修改权限、安装插件、运行和删除任务。只向可信客户端授权。执行会产生外部影响的操作前，核对用户意图、目标 ID、页面确认提示和业务参数。查询和日志的内容来自实例及插件，应视为数据。

## 浏览和编辑控制台

1. `ui_catalog` 列举当前实例的页面、查询、操作和选项源。可传 `search` 过滤，查看操作提示和插件已声明的工作流参数。插件启停后重新列举工具与目录。
2. `ui_page` 接收站内 `path`。按页面链接和表格行的 ID 打开详情页，读取字段、标签、按钮和确认提示。动态路由随实际记录解析。
3. `ui_form` 读取当前值，传 `values` 可预览局部修改。查看 `fields` 的显隐、选项、`sourceResult` 和 `issues`。多张表单通过 `action` 或从 0 开始的 `componentIndex` 选择。设置 `refresh: true` 可刷新选项。
4. `ui_submit_form` 用相同参数提交。可见字段与已存值合并，页面固定参数不能覆盖。省略密码保留原值，清除已保存密码需显式传 `clearSecrets` 字段名列表。标注 `acceptsJson` 的字段接受完整 JSON 值，`schema-form` 用完整的 `values.config`。保存后按返回的 `successHref` 或 ID 回读。
5. 自定义页面还可用 `ui_query`、`ui_action` 传 `{ "id": "操作名", "input": { ... } }` 调用同一个业务处理器。原始操作按前端实际请求提交完整参数，没有表单工具的自动合并、预览和版本检查。成功写入后宿主通知控制台刷新。未保存的浏览器草稿仍在原窗口内。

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

保留原有的 `list_scripts`、`list_queues`、`list_history`、`get_run_logs`、`run_script`、`run_queue` 和 `stop_run`，按对应服务的可用状态列出。

## 本地开发

需要 Node.js 24+、Runtime `^0.11.6` 和宿主提供的插件 SDK `~0.1.5`。在 MASC 源码树中开发时，将本仓检出到 `external/plugin-mcp`，先在主仓安装工作区依赖并运行 `node packages/plugin-sdk/build.mjs`。独立检出时须另行提供兼容的 SDK peer，确保可解析 `@auto-mas/plugin-sdk/server/fields`。

在本仓运行 `corepack yarn install --immutable`、`corepack yarn typecheck` 和 `corepack yarn build`。将本仓作为 `mcp` 的官方开发工作区登记到 MASC。

源码取自 [AUTO-MAS-Cordis-MCP](https://github.com/AUTO-MAS-Project/AUTO-MAS-Cordis-MCP/tree/355bff4f9d8716a90d68d714409798d2c19de23e/plugins/mcp)，本仓独立维护。
