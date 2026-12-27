import { createHash, randomUUID } from 'node:crypto'
import type { Input } from '@auto-mas/plugin-sdk/server/ui'
import { type ConsoleApi, idField, type Offer, record, tool } from './tools.ts'

const queueKeys = ['name', 'enabled', 'items', 'triggers', 'planIds', 'executionTarget', 'scriptBefore', 'scriptAfter', 'extensions']
const planKeys = ['name', 'adapter', 'description', 'referenceScriptId', 'cycle', 'base', 'days', 'dates']

function merge(original: unknown, patch: unknown): unknown {
  if (!record(original) || !record(patch)) return patch
  return { ...original, ...Object.fromEntries(Object.entries(patch).map(([key, value]) =>
    [key, merge(Object.hasOwn(original, key) ? original[key] : undefined, value)])) }
}

function withIds(rows: unknown) {
  if (!Array.isArray(rows)) return rows
  return rows.map(row => record(row) && row.id === undefined ? { ...row, id: randomUUID() } : row)
}

async function load(api: ConsoleApi, kind: string, id?: string) {
  if (kind === 'rules') {
    if (id) throw new Error('全局推送规则不需要 id')
    const data = await api.call(false, 'notification-center.rules')
    if (!record(data) || !record(data.rules)) throw new Error('无法读取推送规则')
    const { rules, ...context } = data
    return { values: rules, context }
  }
  if (kind === 'plan' && !id) {
    return { values: { name: '', adapter: '', cycle: { kind: 'weekly' }, base: {}, days: {}, dates: {} },
      context: { adapters: await api.call(false, 'plans.adapters') } }
  }
  if (kind === 'plugin' && !id) throw new Error('请先用 plugins.list 选择插件 ID')
  const data = await api.call(false, kind === 'plan' ? 'plans.get' : kind === 'queue' ? 'queues.config' : 'plugins.detail', { id })
  if (!record(data)) throw new Error('编辑器未返回配置')
  if (kind === 'queue') {
    const values: Input = {}
    const context = { ...data }
    for (const key of queueKeys) {
      values[key] = context[key]
      delete context[key]
    }
    context.scripts = await api.call(false, 'queues.scripts')
    return { values, context }
  }
  if (kind === 'plan') {
    const { plan, ...context } = data
    if (!record(plan)) throw new Error('计划不存在')
    const { id: _, ...values } = plan
    return { values, context, loaded: plan }
  }
  const { config, ...context } = data
  return { values: { config }, context, profileId: record(data.profiles) ? data.profiles.active : undefined }
}

const hints = {
  queue: 'items 按执行顺序传 [{id?,scriptId,weekdays?}]，星期天是 0，省略 weekdays 表示每天。新增行或更换托管时省略行 id。triggers.daily.slots 为 [{id?,time:"HH:MM",enabled,weekdays?}]。',
  plan: '新建传 name 和 adapter。cycle.kind 为 weekly、fixed 或 rotate。base、days[星期或轮转日]、dates[YYYY-MM-DD] 可设 {run,note,script,account}，空槽用 null。创建后再打开可查看专项字段。',
  plugin: 'values.config 对应当前配置，遵循 context.schema。仅显示已保存的公开值。密码留空沿用已保存值，切换配置后请重新读取。',
  rules: 'kinds 按通知类型填开关。channels 按渠道 ID 修改 enabled、minLevel、queueDigest 和 overrides。覆盖值为 always、never 或 null（恢复按级别）。',
}

async function edit(api: ConsoleApi, args: Input, save: boolean, confirmation?: string) {
  const kind = args.kind as keyof typeof hints
  const id = args.id as string | undefined
  const data = await load(api, kind, id)
  const revision = id || kind === 'rules' ? createHash('sha256').update(JSON.stringify([kind, id, data.profileId, data.values])).digest('hex') : undefined
  if ((save && revision || args.revision !== undefined) && revision !== args.revision) {
    throw new Error('缺少版本或配置已变更，请用 editor_open 重新读取并核对修改')
  }
  const keys = kind === 'queue' ? queueKeys : kind === 'plan' ? planKeys : kind === 'rules' ? ['kinds', 'channels'] : ['config']
  const patch = (args.values ?? {}) as Input
  for (const key of Object.keys(patch)) if (!keys.includes(key)) throw new Error('编辑器没有字段 ' + key)
  // Never echo a draft plugin configuration. Only plugins.detail can apply the host's full secret projection.
  if (!save && kind === 'plugin' && args.values) throw new Error('插件配置预览仅返回已保存的公开值，请省略 values')
  const values = structuredClone(args.replace ? patch : merge(data.values, patch)) as Input
  if (kind === 'queue') {
    values.items = withIds(values.items)
    if (record(values.triggers) && record(values.triggers.daily)) {
      values.triggers.daily.slots = withIds(values.triggers.daily.slots)
    }
  } else if (kind === 'rules' && record(values.channels)) {
    for (const [key, route] of Object.entries(values.channels)) {
      if (!record(route) || !record(data.context.defaultRoute)) throw new Error('渠道规则格式无效')
      if (record(route.overrides)) {
        for (const [type, mode] of Object.entries(route.overrides)) if (mode === null) delete route.overrides[type]
      }
      values.channels[key] = { ...data.context.defaultRoute, ...route }
    }
  }
  if (!save) return { kind, id, revision, values, context: data.context, hint: hints[kind] }
  if (kind === 'plugin') {
    if (!data.context.editable) throw new Error('当前插件配置不可编辑')
    if (!Object.hasOwn(patch, 'config')) throw new Error('请提供 values.config')
    return api.call(true, 'plugins.save', { id, profileId: data.profileId, config: values.config }, confirmation)
  }
  if (kind === 'plan') return api.call(true, 'plans.save', { ...values, id, loaded: data.loaded }, confirmation)
  if (kind === 'rules') return api.call(true, 'notification-center.rules.save', { rules: values }, confirmation)
  return api.call(true, 'queues.save', { ...values, id }, confirmation)
}

const args = {
  kind: { type: 'string', enum: Object.keys(hints) }, id: { ...idField, description: '新建队列或计划、编辑全局推送规则时省略，插件必填' },
  revision: { ...idField, description: '更新已有内容时传 editor_open 返回的 revision' },
  values: { type: 'object', minProperties: 1, description: '递归合并修改，数组整体替换。插件配置放在 config 中。' },
  replace: { type: 'boolean', description: '设为 true 时 values 是完整配置，省略的字段将重置' },
}
const opens = (offer: Offer) => offer.query('plans.get', 'queues.config', 'plugins.detail', 'notification-center.rules')
const saves = (offer: Offer) => offer.action('plans.save', 'queues.save', 'plugins.save', 'notification-center.rules.save')

export const editorTools = [
  tool('editor_open', '打开原生编辑器，获取当前值、版本、选项和提示。队列、计划、推送规则可带 values 试合并修改，不写入。', args, ['kind'],
    (api, input) => edit(api, input, false), { available: opens }),
  tool('editor_save', '新建或修改队列、计划，保存插件当前配置或推送规则。先 editor_open 读取，复用控制台保存校验。', args, ['kind', 'values'],
    (api, input, confirmation) => edit(api, input, true, confirmation), { effect: 'write', available: saves }),
]
