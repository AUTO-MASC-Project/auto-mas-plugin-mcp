import { mcp } from './lib/mcp.ts'
import type { Feature, FeatureRuntime } from '@auto-mas/plugin-sdk/server/features'

export default function createFeature(runtime: FeatureRuntime): Feature {
  return { id: 'mcp', name: 'MCP 工具', description: '通过 MCP 浏览控制台、编辑表单和 Blockly 积木、管理任务与运行记录',
    component: { inject: ['mas.ui'], apply: ctx => mcp(ctx, runtime) } }
}
