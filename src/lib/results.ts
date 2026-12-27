import { open } from 'node:fs/promises'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { FileHandle } from 'node:fs/promises'
import { record } from './tools.ts'

type Content = CallToolResult['content']
type HostFile = { path: string; name: string; open?: () => Promise<FileHandle> }
const hostFile = Symbol.for('auto-masc.download-file')
const maxImage = 8 * 1024 * 1024
const maxFile = 1024 * 1024
const imageTypes: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }
const dataUrl = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/u

/** Marks an answer that is content already. */
export class Contents {
  readonly items: Content
  constructor(items: Content) { this.items = items }
}

/** The answer of a tool. Pictures inside a result, such as a screenshot, become image content. */
export function resultContent(value: unknown): Content {
  const images: Content = []
  const text = JSON.stringify(value ?? null, (_key, item) => {
    const [, mimeType, data] = typeof item === 'string' && item.startsWith('data:image/') ? dataUrl.exec(item) ?? [] : []
    if (!mimeType) return item
    images.push({ type: 'image', mimeType, data })
    return `[图片 ${images.length}]`
  })
  return [{ type: 'text', text }, ...images]
}

/** A download: pictures as images, small files as resources, anything else has to be fetched in the console. */
export async function downloadContent(id: string, value: unknown): Promise<Content> {
  if (value === undefined || value === null) throw new Error('下载不存在')
  if (!(record(value) && (value as Record<symbol, unknown>)[hostFile] === true)) {
    const text = JSON.stringify(value)
    const size = Buffer.byteLength(text)
    if (size > maxFile) return tooLarge(`mas-${id}.json`, size)
    return [{ type: 'text', text: `mas-${id}.json，${size} 字节` }, { type: 'resource', resource: { uri: `mas://download/${encodeURIComponent(id)}`, mimeType: 'application/json', text } }]
  }
  const file = value as unknown as HostFile
  const handle = await (file.open ? file.open() : open(file.path, 'r'))
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error('下载文件不存在')
    const { size } = info
    const image = imageTypes[file.name.split('.').at(-1)!.toLowerCase()]
    if (size > (image ? maxImage : maxFile)) return tooLarge(file.name, size)
    const data = (await handle.readFile()).toString('base64')
    const note = { type: 'text' as const, text: `${file.name}，${size} 字节` }
    return image ? [note, { type: 'image', mimeType: image, data }]
      : [note, { type: 'resource', resource: { uri: `mas://download/${encodeURIComponent(id)}/${encodeURIComponent(file.name)}`, mimeType: 'application/octet-stream', blob: data } }]
  } finally { await handle.close() }
}

function tooLarge(name: string, size: number): Content {
  return [{ type: 'text', text: `${name} 有 ${(size / 1024 / 1024).toFixed(1)} MiB，超过可以直接返回的大小。请到网页控制台下载。` }]
}
