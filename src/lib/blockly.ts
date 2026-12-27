import type { Input } from '@auto-mas/plugin-sdk/server/ui'
import { type ConsoleApi, idField, type Offer, operation, record, tool } from './tools.ts'
import { type Toolbox, outline, workspace } from './workspace.ts'

const kind = { type: 'string', enum: ['node', 'workflow'], description: 'node 节点草稿，workflow 调度工作流' }
const revision = { type: 'integer', minimum: 0, description: '更新必须传原版本，新建省略或填 0' }
const ports = { type: 'array', maxItems: 24, items: { type: 'object', required: ['key'], additionalProperties: false,
  properties: { key: idField, label: { type: 'string' }, type: { type: 'string', enum: ['json', 'number', 'boolean', 'string'] } } } }
const edits = {
  type: 'array', minItems: 1, maxItems: 300,
  description: '按顺序执行。update 改 fields，insert 新增 block，replace 用 block 替换 id，move 移动 id，remove 删除 id。insert/move 的 parentId 指定接到哪一块后面，带 input 则接入该插槽，不传 parentId 则放在画布顶层。move/remove 默认保留并接回后续语句，stack=true 时带走整串。',
  items: { type: 'object', required: ['op'], additionalProperties: false, properties: {
    op: { type: 'string', enum: ['update', 'insert', 'replace', 'remove', 'move'] },
    id: idField, fields: { type: 'object' }, extraState: { type: 'object' }, block: { type: 'object', required: ['type'] },
    x: { type: 'number' }, y: { type: 'number' }, collapsed: { type: 'boolean' },
    enabled: { type: 'boolean', description: '仅 update 工作流开始积木或语句时可用' },
    parentId: idField, input: idField, stack: { type: 'boolean' },
  } },
}
const args = {
  kind, id: idField, revision, name: idField,
  workspace: { type: 'object', description: '完整 Blockly 画布，替换已有内容。更新只传 edits 即可保留其余部分。缺失的积木 ID 会自动补齐。' },
  edits, inputs: { ...ports, description: '节点输入端口' }, outputs: { ...ports, description: '节点输出端口' },
  enabled: { type: 'boolean', description: '启用工作流。新建默认关闭' },
  options: { type: 'object', description: '工作流运行设置，按字段合并。busyWaitMinutes 传 null 可取消限制。', additionalProperties: false,
    properties: { retrigger: { enum: ['skip', 'queue'] }, stopOnThreadFailure: { type: 'boolean' },
      overdue: { enum: ['continue', 'fail', 'pause'] }, busyWaitMinutes: { type: ['number', 'null'] } } },
  variables: { type: 'array', description: '完整的工作流变量列表 [{id,name,type}]', items: { type: 'object', required: ['id', 'name', 'type'] } },
  masInitials: { type: 'object', description: '完整的工作流初值表，键是变量 ID' },
  input: { description: '节点试运行的输入，任意 JSON，缺省为空对象。仅 blockly_preview 且 kind=node 时使用' },
}

async function open(api: ConsoleApi, args: Input) {
  const value = await api.call(false, args.kind === 'node' ? 'workflows.nodes.get' : 'workflows.get', { id: args.id })
  if (!record(value)) throw new Error('未找到该草稿或工作流')
  if (!record(value.workspace)) throw new Error('此工作流没有积木画布，请用 ui_query 查询 workflows.get 查看程序')
  return value
}

async function edit(api: ConsoleApi, args: Input, save: boolean, confirmation?: string) {
  const node = args.kind === 'node'
  const unsupported = node ? ['enabled', 'options', 'variables', 'masInitials'] : ['inputs', 'outputs']
  for (const key of unsupported) if (key in args) throw new Error('此编辑器不支持字段 ' + key)
  const current: Input = args.id ? await open(api, args) : {}
  if (args.id ? (save || args.revision !== undefined) && args.revision !== current.revision : !!args.revision) {
    throw new Error('修订版本缺失或已变更，请重新打开后核对 revision')
  }
  const source = args.workspace ?? current.workspace ?? (args.edits ? {} : undefined)
  if (!record(source)) throw new Error('请提供 workspace、edits 或已有草稿的 id')
  const toolbox = api.offer().query('workflows.toolbox') ? await api.call(false, 'workflows.toolbox', { kind: args.kind }) as Toolbox : undefined
  const canvas = workspace(source, args, toolbox)
  const input = { id: args.id, name: args.name ?? current.name, revision: args.revision ?? 0, workspace: canvas.workspace }
  if (!save) {
    const preview = node ? await api.call(false, 'workflows.nodes.preview', { workspace: canvas.workspace, input: args.input })
      : await api.call(false, 'workflows.workspace.compile', { workspace: canvas.workspace })
    return { ...canvas, ...record(preview) && preview }
  }
  if (!input.name) throw new Error('新建时请填写 name')
  // Node drafts can be incomplete. Publishing and workflow saves are compiled by the Blockly plugin.
  const saved = node
    ? await api.call(true, 'workflows.nodes.save', { ...input, inputs: args.inputs ?? current.inputs, outputs: args.outputs ?? current.outputs }, confirmation)
    : await api.call(true, 'workflows.workspace.save', { ...input, enabled: args.enabled ?? current.enabled ?? false,
      options: { ...record(current.options) && current.options, ...record(args.options) && args.options } }, confirmation)
  return { ...canvas, ...record(saved) && saved }
}

const available = (offer: Offer) => offer.query('workflows.nodes.list')
const saves = (offer: Offer) => offer.action('workflows.nodes.save', 'workflows.workspace.save')
export const blocklyTools = [
  operation('blockly_toolbox', '读取前端积木分类、字段和插槽说明、可拼接模板及完整示例画布。可按类型、插件、节点或选项名搜索。', 'workflows.toolbox',
    'read', { kind, search: { type: 'string' } }, ['kind']),
  tool('blockly_list', '列出节点草稿及版本或工作流。已发布节点和端口用 ui_query 查询 workflows.nodes.published。', { kind }, ['kind'],
    (api, args) => api.call(false, args.kind === 'node' ? 'workflows.nodes.list' : 'workflows.list'), { available }),
  tool('blockly_open', '打开积木画布、修订号、端口或运行设置。orphans 是工作流中未接入开始块的顶层块。', {
    kind, id: idField, outline: { type: 'boolean', description: '大画布可只取积木 ID、字段和连接关系，省略完整程序' },
    blockId: { ...idField, description: '仅查看指定积木和它的 extraState' },
  }, ['kind', 'id'],
    async (api, args) => {
      const value = await open(api, args)
      const canvas = workspace(value.workspace as Input, args)
      if (!args.outline && !args.blockId) return { ...value, ...canvas }
      const { program: _, workspace: __, ...metadata } = value
      return { ...metadata, blockCount: canvas.blockCount, orphans: canvas.orphans,
        variables: canvas.workspace.variables, masInitials: canvas.workspace.masInitials,
        blocks: outline(canvas.workspace, args.blockId as string | undefined) }
    }, { available }),
  tool('blockly_preview', '在副本上试改积木，不会保存或发布。工作流返回画布和编译出的程序；节点返回画布、节点程序，并用 input 试运行一次，给出 output、logs 和节点自己报的 error。', args, ['kind'],
    (api, input) => edit(api, input, false), { available }),
  tool('blockly_save', '创建或修改画布。新建传 name 和 workspace 或 edits，修改传 id、revision 及改动。节点仅存草稿，工作流由服务端编译并校验。', args, ['kind'],
    (api, input, confirmation) => edit(api, input, true, confirmation), { effect: 'write', available: saves }),
  operation('blockly_publish', '发布指定修订的已保存节点草稿，供工作流按版本调用。', 'workflows.nodes.publish', 'write', { id: idField, revision }),
]
