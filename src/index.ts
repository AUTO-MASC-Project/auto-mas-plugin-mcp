import { mcp } from './lib/mcp.ts'
import type { Feature, FeatureRuntime } from '@auto-mas/plugin-sdk/server/features'

export default function createFeature({ version }: FeatureRuntime): Feature {
  return { id: 'mcp', name: 'MCP 工具', description: '公开已配置的托管、队列和运行记录', component: { inject: ['mas.ui'], apply: ctx => mcp(ctx, version) } }
}
