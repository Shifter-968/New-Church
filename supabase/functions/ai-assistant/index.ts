import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const topics: Record<string, string> = {
  help: 'Explain how to navigate the AfriChurch workspace and where users can find their profile, attendance, community, notifications, and settings. Do not invent features.',
  membership: 'Explain the membership record creation trend and its limitations.',
  visitors: 'Explain the visitor record creation trend and its limitations.',
  attendance: 'Explain the attendance check-in trend and its limitations.',
  report: 'Draft a short church leadership report based only on the supplied aggregate counts.',
  compare: 'Compare the supplied aggregate trends, being careful about missing counts and different measurement units.',
}
const response = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

function getPublishableKey(): string | undefined {
  const keys = Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')
  if (keys) {
    try {
      const parsed: unknown = JSON.parse(keys)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const key: unknown = (parsed as Record<string, unknown>).default
        if (typeof key === 'string' && key.trim()) return key
      }
      console.error('SUPABASE_PUBLISHABLE_KEYS has no default publishable key.')
    } catch {
      console.error('SUPABASE_PUBLISHABLE_KEYS is not valid JSON.')
    }
  }
  return Deno.env.get('SUPABASE_ANON_KEY') || undefined
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (request.method !== 'POST') return response(405, { error: 'Method not allowed.' })
  const url = Deno.env.get('SUPABASE_URL')
  const publishableKey = getPublishableKey()
  const openaiKey = Deno.env.get('OPENAI_API_KEY')
  if (!url || !publishableKey || !openaiKey) {
    console.error('Assistant configuration missing:', !url ? 'SUPABASE_URL' : !publishableKey ? 'Supabase publishable key' : 'OPENAI_API_KEY')
    return response(503, { error: 'The assistant is not configured. Contact the platform administrator.' })
  }
  const authorization = request.headers.get('Authorization') || ''
  if (!authorization.startsWith('Bearer ')) return response(401, { error: 'Sign in to use the assistant.' })
  let payload: unknown
  try {
    const text = await request.text()
    if (text.length > 1024) return response(400, { error: 'Invalid request.' })
    payload = JSON.parse(text)
  } catch {
    return response(400, { error: 'Invalid request.' })
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return response(400, { error: 'Invalid request.' })
  const { organization_id, topic, message, plugin } = payload as Record<string, unknown>
  if (typeof organization_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organization_id)) {
    return response(400, { error: 'Invalid request.' })
  }
  const freeText = typeof message === 'string'
  if (!freeText && (typeof topic !== 'string' || !Object.hasOwn(topics, topic))) return response(400, { error: 'Invalid request.' })
  if (freeText && message.trim().length > 4000) return response(400, { error: 'Your message is too long.' })
  const selectedPlugin = typeof plugin === 'string' && ['chat','document','image'].includes(plugin) ? plugin : 'chat'
  const client = createClient(url, publishableKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } })
  const { data: user, error: authError } = await client.auth.getUser(authorization.slice(7))
  if (authError || !user.user) return response(401, { error: 'Your session has expired. Sign in again.' })
  try {
    let context: unknown
    let requestId: string | undefined
    if (freeText) {
      const prepared = await client.rpc('prepare_ai_assistant_request', {
        target_org: organization_id,
        user_message: message,
        requested_plugin: selectedPlugin,
      })
      if (prepared.error) return response(403, { error: prepared.error.message })
      context = prepared.data
      requestId = typeof prepared.data?.request_id === 'string' ? prepared.data.request_id : undefined
    } else {
      const prepared = await client.rpc('prepare_ai_assistant', { target_org: organization_id, requested_topic: topic })
      if (prepared.error) return response(403, { error: prepared.error.message })
      context = prepared.data
    }

    if (selectedPlugin === 'image') {
      const imageUpstream = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: Deno.env.get('OPENAI_IMAGE_MODEL') || 'gpt-image-1',
          prompt: message,
          size: Deno.env.get('OPENAI_IMAGE_SIZE') || '1024x1024',
          quality: Deno.env.get('OPENAI_IMAGE_QUALITY') || 'medium',
          output_format: 'png',
        }),
      })
      if (!imageUpstream.ok) {
        console.error(`OpenAI image request failed with status ${imageUpstream.status}`)
        return response(503, { error: 'The image provider is unavailable. Try again.' })
      }
      const imageResult = await imageUpstream.json()
      const image = imageResult?.data?.[0]?.b64_json
      if (typeof image !== 'string' || !image) return response(502, { error: 'The image provider returned no image.' })
      if (requestId) await client.rpc('consume_ai_usage', { target_request: requestId, used_prompt: 100, used_completion: 1000 })
      return response(200, { answer: 'Your image is ready.', imageBase64: image, mimeType: 'image/png' })
    }

    const documentInstruction = selectedPlugin === 'document'
      ? 'The user selected the Create Document plugin. Return a complete, clearly structured document in Markdown. Include a concise title and useful sections. Do not add an offer to create more.'
      : 'Keep answers chat-friendly, concise, and useful.'
    const prompt = freeText ? String(message) : `${topics[topic as string]}\nAggregate data: ${JSON.stringify(context)}`
    const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: Deno.env.get('OPENAI_MODEL') || 'gpt-4o-mini',
        store: false,
        max_tokens: selectedPlugin === 'document' ? 1800 : 700,
        messages: [
          { role: 'system', content: `You assist AfriChurch users. Use only supplied aggregate data and app information. Counts under 5 are suppressed as null; never infer or estimate them. A member or visitor record creation is not necessarily a new person or actual join. Check-ins are records, not unique attendees. The current month may be incomplete. Never invent statistics, features, identify people, or reveal records outside the user's access scope. Be honest about uncertainty. ${documentInstruction}` },
          { role: 'user', content: `${prompt}\nSupplied access context: ${JSON.stringify(context)}` },
        ],
      }),
    })
    if (!upstream.ok) {
      console.error(`OpenAI request failed with status ${upstream.status}`)
      return response(503, { error: 'The AI provider is unavailable. Check API billing, model access, and try again.' })
    }
    const result = await upstream.json()
    const answer = result?.choices?.[0]?.message?.content
    if (typeof answer !== 'string' || !answer.trim()) return response(502, { error: 'The AI provider returned an empty response.' })
    const usage = result?.usage
    if (requestId) {
      await client.rpc('consume_ai_usage', {
        target_request: requestId,
        used_prompt: Number.isFinite(usage?.prompt_tokens) ? usage.prompt_tokens : 100,
        used_completion: Number.isFinite(usage?.completion_tokens) ? usage.completion_tokens : 500,
      })
    }
    return response(200, {
      answer,
      document: selectedPlugin === 'document',
      chartData: freeText && context && typeof context === 'object' ? (context as Record<string, unknown>).monthly_counts || null : null,
      usage: requestId ? usage || null : null,
    })
  } catch (error) {
    console.error('AI provider request failed', error instanceof Error ? error.name : 'unknown error')
    return response(503, { error: 'The AI provider could not be reached. Try again.' })
  }
})
