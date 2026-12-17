import type { Input } from '@auto-mas/plugin-sdk/server/ui'
import { record } from './tools.ts'

type Socket = { block?: Block; shadow?: Block }
type Block = {
  id: string; type: string; fields?: Input; extraState?: Input; inputs?: Record<string, Socket>; next?: Socket
  x?: number; y?: number; collapsed?: boolean; enabled?: boolean; disabledReasons?: string[]
}

type Location = { block: Block; replace(next?: Block): void; shadow?: boolean }

function requireBlock(value: unknown): asserts value is Block {
  if (!record(value) || typeof value.type !== 'string' || !value.type.trim()) throw new Error('每个积木需要 type')
  if (value.fields !== undefined && !record(value.fields) || value.inputs !== undefined && !record(value.inputs)) {
    throw new Error(value.type + ' 的 fields 和 inputs 必须是对象')
  }
  if (value.next !== undefined && (!record(value.next) || !record(value.next.block) || value.next.shadow)) throw new Error('下一条语句必须放在 next.block')
  if (value.disabledReasons !== undefined && (!Array.isArray(value.disabledReasons) || value.disabledReasons.some(item => typeof item !== 'string'))) {
    throw new Error('disabledReasons 必须是字符串列表')
  }
}

// Index only Blockly connections. Never treat plugin data, variable initial values or comments as blocks.
function index(roots: Block[]) {
  const entries = new Map<string, Location>()
  const missing: Location[] = []
  function visit(location: Location) {
    const { block } = location
    requireBlock(block)
    if (block.id === undefined) missing.push(location)
    else {
      if (typeof block.id !== 'string' || !block.id.trim() || entries.has(block.id)) throw new Error('积木 ID 无效或重复：' + block.id)
      entries.set(block.id, location)
    }
    if (entries.size + missing.length > 300) throw new Error('工作区超过 300 个积木')
    const child = (socket: Socket, remove: () => void) => {
      if (!record(socket) || !socket.block && !socket.shadow) throw new Error(block.type + ' 的连接需要 block 或 shadow')
      for (const key of ['block', 'shadow'] as const) {
        const item = socket[key]
        if (item === undefined) continue
        visit({ block: item, shadow: key === 'shadow', replace(next) {
          if (next) socket[key] = next
          else delete socket[key]
          if (!socket.block && !socket.shadow) remove()
        } })
      }
    }
    if (block.next !== undefined) child(block.next, () => { delete block.next })
    for (const [name, socket] of Object.entries(block.inputs ?? {})) {
      child(socket, () => { delete block.inputs![name] })
    }
  }
  roots.forEach((block, position) => visit({ block, replace(next) {
    if (!next) roots.splice(position, 1)
    else roots[position] = { x: block.x, y: block.y, ...next }
  } }))
  // Older drafts and toolbox templates sometimes lack IDs. An open and a subsequent patch need the same ones.
  let sequence = 0
  for (const location of missing) {
    let id: string
    do { id = 'mcp-' + ++sequence } while (entries.has(id))
    location.block.id = id
    entries.set(id, location)
  }
  return entries
}

function attach(roots: Block[], block: Block, edit: Input) {
  if (!edit.parentId) {
    if (edit.input) throw new Error('连接插槽需要 parentId')
    block.x = Number(edit.x ?? block.x ?? 36 + roots.length * 320)
    block.y = Number(edit.y ?? block.y ?? 36)
    roots.push(block)
    return
  }
  const parent = index(roots).get(String(edit.parentId))?.block
  if (!parent) throw new Error('目标积木不存在或位于移动的积木内：' + edit.parentId)
  delete block.x
  delete block.y
  if (typeof edit.input === 'string') {
    const inputs = parent.inputs ??= {}
    const slot = Object.hasOwn(inputs, edit.input) ? inputs[edit.input] : undefined
    if (slot?.block) throw new Error('插槽已占用，请先移走或替换已有积木')
    parent.inputs = { ...inputs, [edit.input]: { ...slot, block } }
  } else {
    let tail = block
    while (tail.next?.block) tail = tail.next.block
    if (parent.next) tail.next = parent.next
    parent.next = { block }
  }
}

const editKeys: Record<string, string[]> = {
  insert: ['block', 'parentId', 'input', 'x', 'y'],
  update: ['id', 'fields', 'extraState', 'x', 'y', 'collapsed', 'enabled'],
  move: ['id', 'parentId', 'input', 'x', 'y', 'stack'],
  remove: ['id', 'stack'],
  replace: ['id', 'block'],
}

function change(roots: Block[], edit: Input) {
  for (const key of Object.keys(edit)) {
    if (key !== 'op' && !editKeys[String(edit.op)].includes(key)) throw new Error(edit.op + ' 不接受参数 ' + key)
  }
  const location = index(roots).get(String(edit.id))
  if (edit.op === 'insert') {
    requireBlock(edit.block)
    attach(roots, edit.block, edit)
    return
  }
  if (!edit.id || !location) throw new Error('找不到积木：' + (edit.id ?? '请提供 id'))
  const { block } = location
  if (edit.op === 'update') {
    if (Object.keys(edit).length === 2) throw new Error('请指定要更新的字段或属性')
    if (record(edit.fields)) block.fields = { ...block.fields, ...edit.fields }
    if (record(edit.extraState)) block.extraState = edit.extraState
    if (typeof edit.x === 'number') block.x = edit.x
    if (typeof edit.y === 'number') block.y = edit.y
    if (typeof edit.collapsed === 'boolean') block.collapsed = edit.collapsed
    if (typeof edit.enabled === 'boolean') {
      delete block.enabled
      const reasons = new Set(block.disabledReasons)
      if (edit.enabled) reasons.delete('MANUALLY_DISABLED')
      else reasons.add('MANUALLY_DISABLED')
      if (reasons.size) block.disabledReasons = [...reasons]
      else delete block.disabledReasons
    }
    return
  }
  if (edit.op === 'replace') {
    requireBlock(edit.block)
    location.replace({ ...block.next && { next: block.next }, ...edit.block, id: edit.block.id ?? block.id })
    return
  }
  if (edit.op === 'move' && location.shadow) throw new Error('不能移动默认影子积木，请插入实际积木')
  location.replace(edit.stack ? undefined : block.next?.block)
  if (edit.op === 'move') {
    if (!edit.stack) delete block.next
    attach(roots, block, edit)
  }
}

type Entry = {
  type: string; role: 'statement' | 'start' | 'value'; terminal?: boolean
  statementInputs?: string[]; inputs?: Input; fields?: Input; template: Block
  inputChecks?: Record<string, string[]>; outputChecks?: string[]
}
export type Toolbox = { kind: string; categories: { blocks: Entry[] }[] }

// The compiler ignores detached statements and unused sockets. Check canvas compatibility before saving, too.
function checkShape(roots: Block[], toolbox: Toolbox) {
  const entries = toolbox.categories.flatMap(group => group.blocks)
  function visit(block: Block, role?: 'value' | 'statement', accepts?: string[]) {
    const state = block.extraState ?? {}
    const entry = entries.find(item => item.type === block.type &&
      (block.type !== 'mas_wf_plugin' && block.type !== 'mas_wf_call_node' || item.template.extraState?.node === state.node &&
        item.template.extraState?.version === state.version))
    if (!entry) {
      // Blockly still knows how to open old wait blocks and nodes whose provider is currently offline.
      if (toolbox.kind !== 'workflow' || !['mas_wf_wait_seconds', 'mas_wf_plugin', 'mas_wf_call_node', 'mas_wf_node_output', 'mas_wf_start_plugin'].includes(block.type)) {
        throw new Error('工具箱中没有积木 ' + block.type)
      }
    } else {
      if (role && entry.role !== role) throw new Error('积木连接类型不匹配：' + block.id)
      if ((block.disabledReasons?.length || block.enabled === false) && (entry.role === 'value' || toolbox.kind === 'node')) {
        throw new Error('仅工作流的开始积木和语句支持禁用：' + block.id)
      }
      if (accepts && entry.outputChecks && !entry.outputChecks.some(type => accepts.includes(type))) {
        throw new Error(block.id + ' 输出 ' + entry.outputChecks.join('/') + '，插槽需要 ' + accepts.join('/'))
      }
      if (block.next && (entry.terminal || entry.role === 'value')) throw new Error(block.type + ' 不能连接下一条语句')
      for (const key of Object.keys(block.fields ?? {})) {
        if (Object.hasOwn(entry.fields ?? {}, key)) continue
        if (block.type === 'mas_wf_plugin' && key.startsWith('V_') && Array.isArray(state.variantFields)
          && state.variantFields.some(field => record(field) && key === 'V_' + field.key)) continue
        if (block.type.startsWith('mas_wf_wait') && ['TIMEOUT', 'OVERDUE'].includes(key)) continue
        throw new Error(block.type + ' 没有字段 ' + key)
      }
      if (block.type === 'mas_wf_call_node' && block.fields?.NODE !== entry.template.fields?.NODE) {
        throw new Error('调用节点的版本与 extraState 不一致，请使用工具箱模板')
      }
      if (block.type === 'mas_wf_plugin' && state.variants && state.variant !== block.fields?.VARIANT) {
        throw new Error('插件选项与 extraState 不一致，请按选项名搜索模板并替换积木')
      }
    }
    const count = block.type === 'controls_if' ? state.elseIfCount : state.itemCount
    if (count !== undefined && (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > 300)) {
      throw new Error(block.type + ' 的插槽数量无效')
    }
    for (const [name, socket] of Object.entries(block.inputs ?? {})) {
      let slot = name
      if (block.type === 'controls_if') {
        if (/^(IF|DO)\d+$/u.test(name)) slot = name.slice(0, 2) + '0'
        if (slot === 'ELSE' && !state.hasElse || Number(name.slice(2)) > Number(state.elseIfCount ?? 0)) throw new Error('请在 extraState 开启对应的条件分支')
      } else if (['text_join', 'lists_create_with'].includes(block.type) && /^ADD\d+$/u.test(name)) {
        slot = 'ADD0'
        if (Number(name.slice(3)) >= Number(state.itemCount ?? (block.type === 'text_join' ? 2 : 3))) throw new Error('请在 extraState 增加 itemCount')
      }
      if (entry && !Object.hasOwn(entry.inputs ?? {}, slot)) throw new Error(block.type + ' 没有插槽 ' + name)
      const childRole = entry?.statementInputs?.includes(slot) ? 'statement' : 'value'
      const checks = block.type === 'mas_wf_wait_seconds' && name === 'SECONDS' ? ['Number'] : entry?.inputChecks?.[slot]
      if (socket.block) visit(socket.block, childRole, checks)
      if (socket.shadow) visit(socket.shadow, childRole, checks)
    }
    if (block.next?.block) visit(block.next.block, 'statement')
  }
  for (const root of roots) visit(root)
}

export function workspace(source: Input, args: Input, toolbox?: Toolbox) {
  const value = structuredClone(source)
  const blocks = value.blocks ??= { languageVersion: 0, blocks: [] }
  if (!record(blocks) || !Array.isArray(blocks.blocks) || (blocks.languageVersion ?? 0) !== 0) throw new Error('请输入 Blockly 的 blocks.blocks 数组，languageVersion 为 0')
  blocks.languageVersion = 0
  const roots = blocks.blocks
  if (args.variables) value.variables = args.variables
  if (args.masInitials) value.masInitials = args.masInitials
  for (const edit of (args.edits ?? []) as Input[]) {
    if (args.kind === 'node' && edit.enabled !== undefined) throw new Error('只有工作流语句支持启停')
    change(roots, edit)
  }
  const entries = index(roots)
  for (const { block } of entries.values()) {
    if (['mas_wf_var_get', 'mas_wf_var_set', 'mas_wf_for_each'].includes(block.type) && typeof block.fields?.VAR === 'string') {
      block.fields.VAR = { id: block.fields.VAR }
    }
  }
  if (toolbox) checkShape(roots, toolbox)
  const orphans = args.kind === 'workflow' ? roots.filter(block => !block.type.startsWith('mas_wf_start_')).map(block => block.id) : []
  return { workspace: value, blockCount: entries.size, orphans }
}

/** One level per block, so large canvases can be inspected without a copy of the entire serialized program. */
export function outline(source: Input, blockId?: string) {
  const entries = index((source.blocks as { blocks: Block[] }).blocks)
  if (blockId && !entries.has(blockId)) throw new Error('找不到积木：' + blockId)
  return [...entries.values()].filter(({ block }) => !blockId || block.id === blockId).map(({ block, shadow }) => {
    const { id, type, fields, extraState, x, y, next, inputs } = block
    return { id, type, fields, shadow, x, y, next: next?.block?.id,
      disabled: block.enabled === false || !!block.disabledReasons?.length || undefined,
      inputs: inputs && Object.fromEntries(Object.entries(inputs).map(([key, slot]) =>
        [key, { block: slot.block?.id, shadow: slot.shadow?.id }])),
      node: extraState?.node, extraState: blockId ? extraState : undefined }
  })
}
