import test from 'node:test'
import assert from 'node:assert/strict'
import { sermonFileContentType } from './sermonFile.js'

test('sermon uploads accept up to 100 MiB and reject larger files', () => {
  const file = { name: 'sermon.mp4', size: 100 * 1024 * 1024, type: 'video/mp4' }
  assert.equal(sermonFileContentType(file), 'video/mp4')
  assert.equal(sermonFileContentType({ ...file, size: file.size + 1 }), null)
  assert.equal(sermonFileContentType({ ...file, size: 0 }), null)
})

test('sermon file validation preserves supported format handling', () => {
  assert.equal(sermonFileContentType({ name: 'sermon.webm', size: 1, type: 'audio/webm' }), 'audio/webm')
  assert.equal(sermonFileContentType({ name: 'sermon.exe', size: 1 }), null)
})
