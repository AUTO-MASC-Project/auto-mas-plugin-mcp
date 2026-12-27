import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import type { Capabilities, Input, OperationEffect, OperationKind, Page } from '@auto-mas/plugin-sdk/server/ui'

/** The console as the caller of one request may use it. The host decides what is allowed, nothing here does. */
export type ConsoleApi = {
  /** What the caller may use right now. */
  offer(): Offer
  page(path: unknown): Page
  /** `confirmation` is the code the host asked for before a destructive or host operation. */
  invoke(kind: OperationKind, id: string, input?: Input, confirmation?: string): Promise<unknown>
  call(mutation: boolean, id: string, input?: Input, confirmation?: string): Promise<unknown>
}

/** What the caller may use, for choosing the tools to offer. */
export class Offer {
  readonly capabilities: Capabilities
  private readonly ids: Set<string>
  constructor(capabilities: Capabilities) {
    this.capabilities = capabilities
    this.ids = new Set(capabilities.operations.map(({ kind, id }) => `${kind === 'option' ? 'query' : kind}:${id}`))
  }

  query(...ids: string[]) { return ids.some(id => this.ids.has('query:' + id)) }
  action(...ids: string[]) { return ids.some(id => this.ids.has('action:' + id)) }
  /** Works on single game accounts only, not on all of them. */
  get limited() { return this.capabilities.accounts !== 'all' }
}

export function record(value: unknown): value is Input {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export const idField = { type: 'string', pattern: '\\S' }
const confirmationField = { ...idField, description: '确认码。工具返回「需要确认」后，先向用户说明后果，得到同意再用相同的参数带上它重试' }
const validator = new AjvJsonSchemaValidator()

/** Generic tools carry the worst effect they can have. */
function annotations(effect: OperationEffect) {
  return { readOnlyHint: effect === 'read', ...effect !== 'read' && { destructiveHint: effect === 'destructive' || effect === 'host' } }
}

/** Validate the same schema we advertise. Compile once, never compile client-supplied schemas. */
export function tool(name: string, description: string, properties: Record<string, object>, required: string[],
  run: (api: ConsoleApi, args: Input, confirmation?: string) => Promise<unknown> | unknown,
  options: { effect?: OperationEffect; available?: (offer: Offer) => boolean } = {}) {
  const { effect = 'read', available = () => true } = options
  const mutation = effect !== 'read'
  const inputSchema = { type: 'object' as const, properties: { ...properties, ...mutation && { confirmation: confirmationField } }, required, additionalProperties: false }
  const validate = validator.getValidator<Input>(inputSchema)
  const definition: Tool = { name, description, inputSchema, annotations: annotations(effect) }
  return {
    definition, available,
    invoke(api: ConsoleApi, args: Input) {
      const result = validate(args)
      if (!result.valid) throw new Error('工具参数无效：' + result.errorMessage)
      const { confirmation, ...input } = result.data
      return run(api, input, mutation ? confirmation as string | undefined : undefined)
    },
  }
}

/** A tool of its own for one common operation, offered to callers that may use it. */
export function operation(name: string, description: string, id: string, effect: OperationEffect = 'read',
  properties: Record<string, object> = {}, required: string[] = Object.keys(properties), available: (offer: Offer) => boolean = () => true) {
  const mutation = effect !== 'read'
  return tool(name, description, properties, required, (api, input, confirmation) => api.call(mutation, id, input, confirmation), {
    effect, available: offer => (mutation ? offer.action(id) : offer.query(id)) && available(offer),
  })
}
