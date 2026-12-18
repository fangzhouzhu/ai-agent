import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { StoredMessage } from '../storage'

type Image = NonNullable<StoredMessage['attachments']>[number]
type StoredImage = Image & { imageKey?: string }
const keyPattern = /^[a-f0-9]{64}\.[a-z0-9]+$/

// Publish complete files only. A failed transaction may leave an unreferenced
// object, but must never corrupt an object shared by another conversation.
export function putObject(dir: string, bytes: Buffer, extension: string, hash = createHash('sha256').update(bytes).digest('hex')) {
  if (!/^[a-z0-9]+$/i.test(extension) || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('附件格式无效')
  const key = hash + '.' + extension.toLowerCase()
  const path = join(dir, key)
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true })
    const tmp = path + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(tmp, bytes, { flag: 'wx' })
      renameSync(tmp, path)
    } finally { rmSync(tmp, { force: true }) }
  }
  return { key, path }
}

export function putImage(root: string, dataUrl: string) {
  const match = /^data:image\/([a-z0-9]+);base64,([a-z0-9+/]+=*)$/i.exec(dataUrl)
  if (!match) return
  return putObject(join(root, 'images', 'objects'), Buffer.from(match[2], 'base64'), match[1])
}

export function packImages(root: string, message: StoredMessage): StoredMessage {
  if (!message.attachments?.length) return message
  return { ...message, attachments: message.attachments.map((image): StoredImage => {
    const object = putImage(root, image.dataUrl)
    if (!object) return image
    return { ...image, dataUrl: '', filePath: undefined, imageKey: object.key }
  }) }
}

export function unpackImages(root: string, message: StoredMessage): StoredMessage {
  if (!message.attachments?.length) return message
  return { ...message, attachments: message.attachments.map(({ imageKey, ...image }: StoredImage) => {
    if (!imageKey || !keyPattern.test(imageKey)) return image
    const filePath = join(root, 'images', 'objects', imageKey)
    const type = imageKey.split('.')[1]
    return { ...image, filePath, dataUrl: 'data:image/' + type + ';base64,' + readFileSync(filePath).toString('base64') }
  }) }
}
