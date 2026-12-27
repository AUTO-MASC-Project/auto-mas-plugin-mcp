import { formIssues, mergeOptions, selectedValues, visibleFields } from '@auto-mas/plugin-sdk/server/fields'
import type { SchemaNode } from '@auto-mas/plugin-sdk/server/schema'
import type { Component, Field, Input, OptionResult, Page } from '@auto-mas/plugin-sdk/server/ui'
import { record } from './tools.ts'

type Call = (mutation: boolean, id: string, input: Input, confirmation?: string) => Promise<unknown>
const scalar = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value)

// Forms and lists exchange text with FieldInput. Let clients edit the JSON they carry directly.
const jsonText = (field: Field) => field.kind === 'json' || field.kind === 'json-object' || field.kind === 'form' || field.kind === 'list'
  || field.kind === 'file'

function displayValue(field: Field, value: unknown) {
  if (jsonText(field) && typeof value === 'string' && /^\s*(?:\{|\[)/u.test(value)) {
    try { return JSON.parse(value) } catch { /* Keep incomplete JSON editable. */ }
  }
  return value
}

function selectForm(page: Page, args: Input) {
  const matches = page.components.flatMap((widget, componentIndex) => {
    if (args.componentIndex !== undefined && componentIndex !== args.componentIndex) return []
    if (widget.type === 'plugin-config' && (args.componentIndex !== undefined || args.action === 'plugins.save')) {
      throw new Error(`请用 editor_open 和 editor_save 编辑插件配置，kind 为 plugin，id 为 ${widget.fixed?.id}`)
    }
    if (widget.type !== 'form' && widget.type !== 'schema-form' && !(widget.query && widget.fields?.length)) return []
    const id = widget.action ?? widget.query
    if (!id || args.action !== undefined && args.action !== id) return []
    return [{ widget, componentIndex, id }]
  })
  if (matches.length !== 1) {
    if (matches.length) throw new Error('请用 action 或 componentIndex 选择表单。' +
      matches.map(({ componentIndex, widget, id }) => `[${componentIndex}] ${widget.title} (${id})`).join('、'))
    if (page.components.some(widget => widget.type === 'plugin-config')) {
      throw new Error('未找到对应表单。插件配置请用 editor_open 和 editor_save，kind 为 plugin')
    }
    throw new Error('未找到对应的可提交表单，请检查页面、action 和 componentIndex')
  }
  return matches[0]
}

// The console sends the source's dependencies and owner IDs, never the entire draft.
async function loadOptions(widget: Component, field: Field, values: Input, refresh: boolean, call: Call): Promise<OptionResult> {
  const context = { ...values, ...widget.fixed }
  const keys = [field.sourceBy, ...field.sourceInputs ?? []]
  const inputs = Object.fromEntries(keys.flatMap(key => {
    if (!key || widget.fields?.some(input => input.key === key && input.kind === 'password')) return []
    const value = context[key]
    return scalar(value) && String(value).trim() ? [[key, value]] : []
  }))
  const { scriptId } = context
  const accountId = context.accountId ?? (widget.action === 'accounts.create' ? context.id : undefined)
  if (typeof scriptId === 'string' && scriptId) inputs.scriptId = scriptId
  if (typeof accountId === 'string' && accountId) inputs.accountId = accountId
  const selected = selectedValues(field, values[field.key]) ?? []
  try {
    const data = await call(false, field.source!, { values: inputs, selected, ...refresh && { refresh } })
    if (!record(data) || typeof data.applicable !== 'boolean' || !Array.isArray(data.options)
      || !['fresh', 'stale', 'failed'].includes(String(data.state))) throw new Error('选项源返回格式无效')
    return data as OptionResult
  } catch (error) {
    return { applicable: true, state: 'failed', options: [], message: error instanceof Error ? error.message : '无法读取选项' }
  }
}

// A schema may protect an entire value or a nested key (including references and unions).
function protectedSchema(node?: SchemaNode): boolean {
  if (!node) return false
  const meta = node.meta
  return meta?.hidden === true || meta?.password === true || meta?.writeOnly === true ||
    meta?.role === 'secret' || meta?.role === 'password' || protectedSchema(node.inner) || protectedSchema(node.key) ||
    Object.values(node.dict ?? {}).some(protectedSchema) || !!node.list?.some(protectedSchema)
}

export async function form(page: Page, args: Input, call: Call, submit: boolean, confirmation?: string) {
  const { widget, id, componentIndex } = selectForm(page, args)
  const { values: patch = {}, clearSecrets = [], refresh = false } = args
  if (!record(patch)) throw new Error('values 必须是对象')
  if (!Array.isArray(clearSecrets) || !clearSecrets.every(key => typeof key === 'string')) throw new Error('clearSecrets 必须是字段名列表')
  if (typeof refresh !== 'boolean') throw new Error('refresh 必须是布尔值')
  const { title, query, action, fixed = {}, queryInput = {}, fields = [], initial = {}, schema } = widget
  const info = { path: page.path ?? args.path, componentIndex, title, query, action, submitLabel: widget.submitLabel }
  const byKey = new Map(fields.map(field => [field.key, field]))
  for (const key of Object.keys(patch)) {
    if (Object.hasOwn(fixed, key) || !action && Object.hasOwn(queryInput, key)) throw new Error(`不能覆盖固定字段 ${key}`)
    if (widget.type === 'schema-form' ? key !== 'config' : !byKey.has(key)) throw new Error(`表单没有字段 ${key}`)
    if (byKey.get(key)?.kind === 'password' && typeof patch[key] !== 'string') throw new Error(`${key} 需要密码文本`)
  }
  const cleared = new Set<string>(clearSecrets)
  for (const key of cleared) {
    const field = byKey.get(key)
    if (field?.kind !== 'password' || !field.saved || Object.hasOwn(patch, key)) throw new Error(`无法清除密码字段 ${key}`)
  }
  const data = query && action ? await call(false, query, queryInput) : undefined
  if (widget.type === 'schema-form') {
    const config = Object.hasOwn(patch, 'config') ? patch.config : query ? data : widget.initialValue
    const hidden = protectedSchema(schema)
    if (!submit) return { ...info, fixed, schema, values: hidden ? {} : { config }, hidden, validation: '提交时由插件校验完整的 values.config' }
    if (!Object.hasOwn(patch, 'config')) throw new Error('请在 values.config 中提供完整配置')
    const result = await call(!!action, id, { config, ...(action ? fixed : queryInput) }, confirmation)
    return { ...info, result: hidden ? undefined : result, successHref: widget.successHref }
  }

  // Match WidgetSection's precedence. A new parent clears its dependent unless this patch also sets it.
  const stored = Object.fromEntries(fields.map(field => {
    const { key, kind } = field
    const value = record(data) ? data[key] : undefined
    const usable = scalar(value) || Array.isArray(value) && value.every(scalar) || jsonText(field) && value != null
    return [key, kind === 'password' ? undefined : usable ? value : initial[key]]
  }))
  const values = Object.fromEntries(fields.map(({ key, kind, default: fallback }) =>
    [key, kind === 'password' ? undefined : stored[key] ?? fallback ?? (kind === 'boolean' ? false : undefined)]))
  for (const field of fields) {
    const parent = field.sourceBy
    if (parent && Object.hasOwn(patch, parent) && patch[parent] !== values[parent]) values[field.key] = ''
  }
  const draft: Input = { ...values, ...patch }
  for (const field of fields) {
    const value = draft[field.key]
    if (jsonText(field) && value != null && typeof value !== 'string') draft[field.key] = JSON.stringify(value)
  }
  const context = { ...initial, ...fixed }
  const applicable = visibleFields(fields, draft, context)
  const sources = new Map<string, OptionResult>()
  await Promise.all(applicable.filter(field => field.source).map(async field => {
    sources.set(field.key, await loadOptions(widget, field, draft, refresh, call))
  }))
  const shown = new Set(applicable.filter(field => sources.get(field.key)?.applicable !== false).map(field => field.key))
  const issues = formIssues(fields, draft, context, { kept: field => !!field.saved && !cleared.has(field.key) })
    .filter(issue => shown.has(issue.key))
  for (const key of [...Object.keys(patch), ...cleared]) {
    if (!shown.has(key)) issues.push({ key, message: '字段当前不可见，请检查前置选项' })
  }
  for (const field of applicable) {
    const key = field.key
    if (!shown.has(key) || field.allowCustom || !['select', 'multiselect'].includes(field.kind ?? '') || issues.some(item => item.key === key)) continue
    const source = sources.get(key)
    const options = mergeOptions(field, source?.options)
    const saved = selectedValues(field, stored[key]) ?? []
    const invalid = selectedValues(field, draft[key])?.some(value =>
      !saved.includes(value) && !options.some(option => option.value === value && !option.disabled))
    if (invalid && (source || field.options)) issues.push({ key, message: source?.state === 'failed' ? '无法读取选项，请刷新后重试' : '请重新选择可用选项' })
  }
  const visible = fields.filter(field => shown.has(field.key))
  const privateField = (field: Field) => field.kind === 'password' || protectedSchema(sources.get(field.key)?.schema)
  if (!submit) return {
    ...info, fixed, sections: widget.sections, issues, clearSecrets,
    values: Object.fromEntries(visible.filter(field => !privateField(field)).map(field => [field.key, displayValue(field, draft[field.key])])),
    fields: fields.map(field => {
      const { options, ...sourceResult } = sources.get(field.key) ?? {}
      return { ...field, visible: shown.has(field.key), ...jsonText(field) && { acceptsJson: true },
        ...privateField(field) && { default: undefined, writeOnly: true },
        ...options && { options: mergeOptions(field, options), sourceResult } }
    }),
  }
  if (issues.length) throw new Error(issues.map(issue => `${issue.key} ${issue.message}`).join('，'))
  const input = Object.fromEntries(visible.filter(({ key }) => draft[key] != null).map(({ key }) => [key, draft[key]]))
  if (cleared.size) input.$clearSecrets = [...cleared]
  const payload = { ...input, ...(action ? fixed : queryInput) }
  const result = await call(!!action, id, payload, confirmation)
  // Some third-party actions return a copy of the submitted row.
  const secrets = new Set(fields.filter(privateField).map(field => field.key))
  const safeResult = secrets.size && result != null ? JSON.parse(JSON.stringify(result, (key, value) =>
    secrets.has(key) || record(value) && Object.hasOwn(value, '$sealed') ? undefined : value) ?? 'null') : result
  const row = { ...payload, ...record(safeResult) && safeResult }
  const href = widget.successHref?.replace(/\{([\w-]+)\}/gu, (token, key: string) =>
    !secrets.has(key) && Object.hasOwn(row, key) && scalar(row[key]) ? encodeURIComponent(String(row[key])) : token)
  return { ...info, result: safeResult, successHref: href }
}
