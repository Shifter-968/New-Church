import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { transform } from 'esbuild'

async function createHandler(env) {
  const source = await readFile(new URL('../supabase/functions/ai-assistant/index.ts', import.meta.url), 'utf8')
  const { code } = await transform(source, { loader: 'ts', format: 'cjs', target: 'es2022' })
  let handler
  let usedKey
  let outbound
  const rpcCalls = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'test-user' } }, error: null }) },
    rpc: async (name, args) => {
      rpcCalls.push({ name, args })
      return { data: name === 'prepare_ai_assistant_request'
        ? { request_id: '00000000-0000-0000-0000-000000000002', monthly_counts: [] }
        : {}, error: null }
    },
  }
  vm.runInNewContext(code, {
    Deno: { env: { get: (name) => env[name] }, serve: (fn) => { handler = fn } },
    require: () => ({ createClient: (_url, key) => { usedKey = key; return client } }),
    fetch: async (_url, options) => {
      outbound = options.body
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Test answer' } }] }))
    },
    Response, Request, console: { error() {} },
  })
  return {
    invoke: (body = { organization_id: '00000000-0000-0000-0000-000000000001', topic: 'help' }) => handler(new Request('https://example.invalid', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token' },
      body: JSON.stringify(body),
    })),
    key: () => usedKey,
    outbound: () => outbound,
    rpcCalls: () => rpcCalls,
  }
}

test('assistant uses Supabase default publishable key without sending it to OpenAI', async () => {
  const app = await createHandler({
    SUPABASE_URL: 'https://example.invalid', OPENAI_API_KEY: 'test-private',
    SUPABASE_PUBLISHABLE_KEYS: '{"default":"test-publishable"}',
  })
  assert.equal((await app.invoke()).status, 200)
  assert.equal(app.key(), 'test-publishable')
  assert.ok(!app.outbound().includes('test-publishable'))
  assert.ok(!app.outbound().includes('test-private'))
})

test('assistant supports legacy anon key and reports missing credentials', async () => {
  const legacy = await createHandler({ SUPABASE_URL: 'https://example.invalid', OPENAI_API_KEY: 'test-private', SUPABASE_ANON_KEY: 'test-anon' })
  assert.equal((await legacy.invoke()).status, 200)
  assert.equal(legacy.key(), 'test-anon')
  const missing = await createHandler({ SUPABASE_URL: 'https://example.invalid', OPENAI_API_KEY: 'test-private' })
  assert.equal((await missing.invoke()).status, 503)
})

test('assistant accepts friendly free-text requests and preserves conversation context', async () => {
  const app = await createHandler({
    SUPABASE_URL: 'https://example.invalid',
    OPENAI_API_KEY: 'test-private',
    SUPABASE_ANON_KEY: 'test-anon',
  })
  const response = await app.invoke({
    organization_id: '00000000-0000-0000-0000-000000000001',
    message: 'Are there any new sermons?',
    plugin: 'chat',
    history: [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hello! How can I help?' },
    ],
  })
  assert.equal(response.status, 200)
  assert.ok(app.rpcCalls().some((call) => call.name === 'prepare_ai_assistant_request'))
  const request = JSON.parse(app.outbound())
  assert.ok(request.messages.some((message) => message.content.includes('Are there any new sermons?')))
  assert.ok(request.tools.some((tool) => tool.function.name === 'list_sermons'))
  assert.ok(request.tools.some((tool) => tool.function.name === 'list_connect_messages'))
})
