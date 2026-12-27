import type { Input, OperationEffect } from '@auto-mas/plugin-sdk/server/ui'
import { form } from './forms.ts'
import { Contents, downloadContent } from './results.ts'
import { type ConsoleApi, idField, tool } from './tools.ts'

// Native views have no declarative form. Point callers at their data sources and editors.
const ownAccounts = 'hosted-access.list'
const guides: Record<string, string> = {
  [ownAccounts]: '自己的游戏账号。用 list_my_accounts 查看，ui_page 打开 /my-hosted/{accountId} 看运行情况，ui_form 和 ui_submit_form 用 /my-hosted/{accountId}/edit 修改设置，run_my_account 立即运行。',
  'scripts.list': '托管和账号。ui_page /scripts/new 列出专项，ui_form 打开 /scripts/new/{adapter}、/scripts/{id}/edit、/scripts/{id}/accounts/new 或 /scripts/{id}/accounts/{accountId}/edit。scripts.workbench 同时列出账号。',
  'maa.task.settings': 'MAA 账号表单的 taskSettings 可直接传 JSON 对象。先查询 maa.task.settings {scriptId,accountId?} 查看任务字段与默认值。保留未修改的任务，原生模式需要在 MAA 窗口设置。',
  'notification-center.rules': '推送规则。用 editor_open / editor_save，kind=rules。按通知种类和渠道配置，无需发送测试通知。',
  'queues.config': '调度队列。用 editor_open / editor_save，kind=queue。queues.preflight 可预检，queues.results 查看结果。',
  'plans.get': '计划。用 editor_open / editor_save，kind=plan。plans.context 用 {planId,scriptId?,accountId?}，plans.preview 可再传 days。',
  'plugins.detail': '插件配置。用 editor_open / editor_save，kind=plugin。plugins.profile-switch 用 {id,profileId}，plugins.toggle 用 {id,enabled}。',
  'workflows.nodes.list': '自定义节点。blockly_toolbox 查看积木，blockly_list、blockly_open、blockly_preview、blockly_save 编辑，blockly_publish 发布，kind=node。',
  'workflows.list': '工作流。workflows.sources 列出触发器、托管、队列、发布节点和插件参数。用 blockly_save 保存画布，kind=workflow。workflows.enable 用 {id,enabled}，workflows.start 用 {id,threadId?,payload?}，workflows.runs 用 {workflowId?}，workflows.run / stop / retry / confirm 用运行 {id}。',
}

const effects: Record<OperationEffect, string> = { read: '只读', write: '修改', run: '运行', destructive: '不可恢复', host: '影响主机' }
const kinds = { query: 'queries', action: 'actions', download: 'downloads' } as const
const searchLimit = 40

/** What the caller may use. Everything there is would be too long for an administrator, so details come with a search. */
function catalog(api: ConsoleApi, args: Input) {
  const offer = api.offer()
  const { level, accounts, pages, operations } = offer.capabilities
  const search = String(args.search ?? '').trim().toLowerCase()
  const matches = (...items: (string | undefined)[]) => items.some(item => item?.toLowerCase().includes(search))
  const guidesFor = (test: (id: string, text: string) => boolean) => Object.entries(guides)
    .flatMap(([id, text]) => offer.query(id) && (offer.limited || id !== ownAccounts) && test(id, text) ? [text] : [])
  if (search) {
    const found = operations.filter(({ id, name, category, description }) => matches(id, name, category, description))
    // Whoever types an ID wants that one first.
    found.sort((a, b) => Number(b.id.toLowerCase() === search) - Number(a.id.toLowerCase() === search))
    return {
      pages: pages.filter(({ id, title, path, description }) => matches(id, title, path, description)),
      guides: guidesFor((id, text) => matches(id, text)),
      operations: found.slice(0, searchLimit),
      ...found.length > searchLimit && { more: `还有 ${found.length - searchLimit} 项，请换更具体的关键词` },
      ...accounts !== 'all' && { accounts: accounts.filter(({ scriptId, script, accountId, account }) => matches(scriptId, script, accountId, account)) },
    }
  }
  const lines = { queries: [] as string[], actions: [] as string[], downloads: [] as string[] }
  for (const { kind, id, name, effect } of operations) {
    if (kind !== 'option') lines[kinds[kind]].push([id, name, kind === 'action' && effect !== 'write' && `[${effects[effect]}]`].filter(Boolean).join(' '))
  }
  return { level, accounts, pages: pages.map(({ title, path }) => `${path} ${title}`), guides: guidesFor(() => true), ...lines,
    options: `${operations.filter(({ kind }) => kind === 'option').length} 个选项源，用 search 查找`,
    hint: '用 search 查找操作的说明和参数' }
}

const path = { type: 'string', pattern: '^/(?!/)', description: '站内页面路径，如 /scripts/new/general' }
const operation = { id: idField, input: { type: 'object', description: '与控制台相同的业务参数，默认为 {}' } }
const formArgs = {
  path, action: { ...idField, description: '多表单时选择 action 或 query ID' },
  componentIndex: { type: 'integer', minimum: 0, description: '也可以用 ui_page 返回的 components 数组下标选表单' },
  values: { type: 'object', description: '仅传要改的字段，按 key 填值。schema-form 使用完整的 config。' },
  clearSecrets: { type: 'array', items: idField, uniqueItems: true, description: '仅列出要清除的已保存密码字段，省略即保留' },
  refresh: { type: 'boolean', description: '强制刷新联动选项' },
}

export const consoleTools = [
  tool('ui_catalog', '列出当前账号能打开的页面和能用的查询、操作、下载，以及可以操作的游戏账号。先看 guides。传 search 按 ID、名称或说明查找，返回说明、参数和影响。', {
    search: { type: 'string', description: '关键词或操作 ID' },
  }, [], catalog),
  tool('ui_page', '打开控制台页面，读取组件、表单、标签、跳转链接、表格列、行操作和确认提示。支持带实际 ID 的动态路径。', { path }, ['path'],
    (api, args) => api.page(args.path)),
  tool('ui_query', '调用 ui_catalog 的 queries 中的查询。选项源可传 {values,selected,refresh}。不会调用操作。', operation, ['id'],
    (api, args) => api.call(false, String(args.id), args.input as Input)),
  tool('ui_action', '调用 ui_catalog 中的前端操作，可能立即运行、删除或变更配置。先检查页面及确认提示。表单和积木优先用专用工具。', operation, ['id'],
    (api, args, confirmation) => api.call(true, String(args.id), args.input as Input, confirmation), { effect: 'host' }),
  tool('ui_form', '读取表单当前值和选项。传 values 可预览联动、显隐与校验问题，不保存。', formArgs, ['path'],
    (api, args) => form(api.page(args.path), args, api.call, false)),
  tool('ui_submit_form', '用与 ui_form 相同的参数提交一次，合并已有值并保留页面固定字段。按 successHref 或返回的 ID 回读。', formArgs, ['path'],
    (api, args, confirmation) => form(api.page(args.path), args, api.call, true, confirmation), { effect: 'host' }),
  tool('ui_download', '取得 ui_catalog 的 downloads 中的文件。图片直接显示，小文件附在结果里，过大的文件需要到网页下载。', operation, ['id'],
    async (api, args) => new Contents(await downloadContent(String(args.id), await api.invoke('download', String(args.id), args.input as Input))),
    { available: offer => offer.capabilities.operations.some(({ kind }) => kind === 'download') }),
]
