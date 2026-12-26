import type { Input } from '@auto-mas/plugin-sdk/server/ui'
import { form } from './forms.ts'
import { type ConsoleApi, idField, record, tool } from './tools.ts'

// Native views have no declarative form. Point callers at their data sources and editors.
const guides: Record<string, string> = {
  'scripts.list': '托管和账号。ui_page /scripts/new 列出专项，ui_form 打开 /scripts/new/{adapter}、/scripts/{id}/edit、/scripts/{id}/accounts/new 或 /scripts/{id}/accounts/{accountId}/edit。scripts.workbench 同时列出账号。',
  'maa.task.settings': 'MAA 账号表单的 taskSettings 可直接传 JSON 对象。先查询 maa.task.settings {scriptId,accountId?} 查看任务字段与默认值。保留未修改的任务，原生模式需要在 MAA 窗口设置。',
  'notification-center.rules': '推送规则。用 editor_open / editor_save，kind=rules。按通知种类和渠道配置，无需发送测试通知。',
  'queues.config': '调度队列。用 editor_open / editor_save，kind=queue。queues.preflight 可预检，queues.results 查看结果。',
  'plans.get': '计划。用 editor_open / editor_save，kind=plan。plans.context 用 {planId,scriptId?,accountId?}，plans.preview 可再传 days。',
  'plugins.detail': '插件配置。用 editor_open / editor_save，kind=plugin。plugins.profile-switch 用 {id,profileId}，plugins.toggle 用 {id,enabled}。',
  'workflows.nodes.list': '自定义节点。blockly_toolbox 查看积木，blockly_list、blockly_open、blockly_preview、blockly_save 编辑，blockly_publish 发布，kind=node。',
  'workflows.list': '工作流。workflows.sources 列出触发器、托管、队列、发布节点和插件参数。用 blockly_save 保存画布，kind=workflow。workflows.enable 用 {id,enabled}，workflows.start 用 {id,threadId?,payload?}，workflows.runs 用 {workflowId?}，workflows.run / stop / retry / confirm 用运行 {id}。',
}

async function catalog({ ui, call }: ConsoleApi, args: Input) {
  const search = String(args.search ?? '').trim().toLowerCase()
  const matches = (...items: (string | undefined)[]) => !search || items.some(item => item?.toLowerCase().includes(search))
  const pages = [...ui.pages.values()].flatMap(({ id, title, path = '/' + id, view, description }) =>
    matches(id, path, title, view, description) ? [{ id, title, path, view }] : [])
  const methods = ui.workflowMethods
  const ids = (handlers: Map<string, unknown>) => [...handlers.keys()].filter(id => {
    const method = methods?.get(id)
    return matches(id, method?.name, method?.description)
  }).sort()
  const queries = ids(ui.queries)
  const actions = ids(ui.actions)
  const options = queries.filter(id => ui.hasOptionSource(id))
  const declared = search ? [...queries, ...actions].filter(id => methods?.has(id)) : []
  const params = new Map<string, unknown>()
  // The scheduler projects Schemastery fields to the public schema, excluding private defaults.
  if (declared.length && ui.queries.has('workflows.sources')) {
    const sources = await call(false, 'workflows.sources')
    if (record(sources) && Array.isArray(sources.nodes)) {
      for (const node of sources.nodes) if (record(node) && typeof node.id === 'string') params.set(node.id, node.fields)
    }
  }
  return {
    pages, queries, actions, options,
    guides: Object.entries(guides).flatMap(([id, text]) => ui.queries.has(id) && matches(id, text) ? [text] : []),
    // Only include detailed plugin declarations on a search, to keep the initial list small.
    methods: declared.length ? Object.fromEntries(declared.map(id => [id, { ...methods.get(id), params: params.get('method:' + id) }])) : undefined,
  }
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
  tool('ui_catalog', '实时搜索已启用的控制台页面、业务查询、操作和选项源。先看 guides，按操作 ID 搜索可获得插件声明的参数。', {
    search: { type: 'string' },
  }, [], catalog),
  tool('ui_page', '打开控制台页面，读取组件、表单、标签、跳转链接、表格列、行操作和确认提示。支持带实际 ID 的动态路径。', { path }, ['path'],
    (api, args) => api.page(args.path)),
  tool('ui_query', '调用 ui_catalog 的 queries 中的查询。选项源可传 {values,selected,refresh}。不会调用操作。', operation, ['id'],
    (api, args) => api.call(false, String(args.id), args.input as Input)),
  tool('ui_action', '调用 ui_catalog 中的前端操作，可能立即运行、删除或变更配置。先检查页面及确认提示。表单和积木优先用专用工具。', operation, ['id'],
    (api, args) => api.call(true, String(args.id), args.input as Input), { mutation: true }),
  tool('ui_form', '读取表单当前值和选项。传 values 可预览联动、显隐与校验问题，不保存。', formArgs, ['path'],
    (api, args) => form(api.page(args.path), args, api.call, false)),
  tool('ui_submit_form', '用与 ui_form 相同的参数提交一次，合并已有值并保留页面固定字段。按 successHref 或返回的 ID 回读。', formArgs, ['path'],
    (api, args) => form(api.page(args.path), args, api.call, true), { mutation: true }),
]
