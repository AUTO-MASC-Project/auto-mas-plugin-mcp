import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import type { Input, Page, UiRegistry } from '@auto-mas/plugin-sdk/server/ui'

export type ConsoleApi = {
  ui: UiRegistry
  page(path: unknown): Page
  call(mutation: boolean, id: string, input?: Input): Promise<unknown>
}

export function record(value: unknown): value is Input {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export const idField = { type: 'string', pattern: '\\S' }
const validator = new AjvJsonSchemaValidator()

/** Validate the same schema we advertise. Compile once, never compile client-supplied schemas. */
export function tool(name: string, description: string, properties: Record<string, object>, required: string[],
  run: (api: ConsoleApi, args: Input) => Promise<unknown> | unknown,
  options: { mutation?: boolean; available?: (ui: UiRegistry) => boolean } = {}) {
  const inputSchema = { type: 'object' as const, properties, required, additionalProperties: false }
  const validate = validator.getValidator<Input>(inputSchema)
  const definition: Tool = { name, description, inputSchema, annotations: { readOnlyHint: !options.mutation } }
  return {
    definition,
    available: options.available ?? (() => true),
    invoke(api: ConsoleApi, args: Input) {
      const result = validate(args)
      if (!result.valid) throw new Error('工具参数无效：' + result.errorMessage)
      return run(api, result.data)
    },
  }
}

export function operation(name: string, description: string, id: string, mutation = false,
  properties: Record<string, object> = {}, required: string[] = Object.keys(properties)) {
  return tool(name, description, properties, required, (api, input) => api.call(mutation, id, input), {
    mutation, available: ui => (mutation ? ui.actions : ui.queries).has(id),
  })
}
