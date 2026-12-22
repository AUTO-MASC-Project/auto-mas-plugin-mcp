import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { AccessService } from '@auto-mas/plugin-sdk/server/access'
import type { FeatureRuntime } from '@auto-mas/plugin-sdk/server/features'
import type { UiAccess, UiRegistry } from '@auto-mas/plugin-sdk/server/ui'
import { type ConsoleApi, idField, operation, record } from './tools.ts'
import { consoleTools } from './console.ts'
import { editorTools } from './editors.ts'
import { blocklyTools } from './blockly.ts'

const tools = [
  operation('list_scripts', '列出可用脚本托管', 'scripts.list'),
  operation('list_queues', '列出调度队列', 'queues.list'),
  operation('list_history', '查看最近运行结果', 'history.list'),
  operation('get_run_logs', '按运行 ID 查看任务日志', 'runs.logs', false, { id: idField }),
  operation('run_script', '启动一个已配置的托管', 'scripts.run', true, { id: idField }),
  operation('run_queue', '启动一个已配置的调度队列', 'queues.run', true, { id: idField }),
  operation('stop_run', '停止指定 ID 的运行', 'runs.stop', true, { id: idField }),
  ...consoleTools, ...editorTools, ...blocklyTools,
]

export function mcp(ctx: Parameters<UiRegistry['route']>[0], runtime: FeatureRuntime) {
  const ui = ctx.get('mas.ui') as UiRegistry
  ui.route(ctx, '/mcp', async (request, response, input, actor) => {
    // A delegated page grant must never imply general console access.
    if (actor?.role !== 'admin') {
      response.writeHead(403, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: '仅管理员可使用 MCP' }))
      return
    }
    const current = () => {
      if (response.destroyed || ctx.get('mas.ui') !== ui) return false
      const identity = runtime.auth.identity(request, actor.userId !== undefined)
      if (identity?.kind === 'trusted') return actor.userId === undefined
      const access = ctx.get('mas.access') as AccessService | undefined
      return identity?.kind === 'account' && identity.userId === actor.userId && access?.principal(identity)?.role === 'admin'
    }
    // Trusted local callers have no login account; everybody else keeps the limits of the own level.
    const console: UiAccess = { actor, allows: requirement => actor.userId === undefined
      || !!(ctx.get('mas.access') as AccessService | undefined)?.allows(actor, requirement) }
    const api: ConsoleApi = {
      ui,
      page(path) {
        if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) throw new Error('请输入控制台页面路径')
        const page = ui.resolve(path.length > 1 ? path.replace(/\/$/u, '') : path, console)
        if (!page) throw new Error('页面不存在或对应插件未启用')
        return ui.describePage(page, console)
      },
      async call(mutation, id, args = {}) {
        const handler = (mutation ? ui.actions : ui.queries).get(id)
        if (!handler) throw new Error('当前插件未注册此' + (mutation ? '操作' : '查询') + '：' + id)
        if (!current()) throw new Error('访问权限已变更')
        if (!ui.allowsHandler(console, mutation, id, args)) throw new Error('当前账号的等级不足以使用：' + id)
        const value = await handler(args, actor, current)
        if (mutation) runtime.publish()
        else if (!current()) throw new Error('访问权限已变更')
        return value
      },
    }
    const server = new Server({ name: 'cordis-mas', version: runtime.version }, {
      capabilities: { tools: {} },
      instructions: '先用 ui_catalog 发现页面和操作。表单先预览再提交，原生编辑器用 editor_open，积木从 blockly_toolbox 开始。操作使用当前管理员权限，修改、发布、执行及删除前请确认用户意图。',
    })
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: tools.filter(tool => tool.available(ui)).map(tool => tool.definition),
    }))
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      try {
        const tool = tools.find(tool => tool.definition.name === params.name)
        if (!tool?.available(ui)) throw new Error('工具不可用，请刷新工具列表并检查插件状态')
        const value = await tool.invoke(api, params.arguments ?? {})
        return { content: [{ type: 'text', text: JSON.stringify(value ?? null) }] }
      } catch (error) {
        const field = record(error) && typeof error.field === 'string' ? error.field + '：' : ''
        return { isError: true, content: [{ type: 'text', text: field + (error instanceof Error ? error.message : String(error)) }] }
      }
    })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    response.once('close', () => { void server.close() })
    await server.connect(transport)
    await transport.handleRequest(request, response, input)
  })
}
