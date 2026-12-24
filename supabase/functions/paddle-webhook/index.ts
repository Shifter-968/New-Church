import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, paddle-signature',
}

function paddleSignatureParts(header: string) {
  return Object.fromEntries(
    header.split(';').map((part) => part.trim().split('=', 2)).filter((parts) => parts.length === 2)
  )
}

async function verifyPaddleSignature(rawBody: string, secret: string, signature: string) {
  const parts = paddleSignatureParts(signature)
  const timestamp = parts.ts
  const expectedSignature = parts.h1
  if (!timestamp || !expectedSignature) return false
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false

  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signed = await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}:${rawBody}`))
  const actual = Array.from(new Uint8Array(signed), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return actual === expectedSignature
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders })

  const signature = request.headers.get('paddle-signature') || ''
  const rawBody = await request.text()
  const secret = Deno.env.get('PADDLE_NOTIFICATION_WEBHOOK_SECRET') || ''

  if (!signature || !rawBody || !secret) {
    return new Response('Missing webhook configuration', { status: 400, headers: corsHeaders })
  }

  if (!(await verifyPaddleSignature(rawBody, secret, signature))) {
    return new Response('Invalid signature', { status: 401, headers: corsHeaders })
  }

  try {
    const payload = JSON.parse(rawBody)
    const eventId = payload.event_id
    const eventType = payload.event_type
    const occurredAt = payload.occurred_at || null
    if (!eventId || !eventType) return new Response('Malformed event', { status: 400, headers: corsHeaders })

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false } },
    )

    const { error: ledgerError } = await supabase.from('paddle_webhook_events').insert({
      event_id: eventId,
      event_type: eventType,
      occurred_at: occurredAt,
    })
    if (ledgerError && !ledgerError.message.toLowerCase().includes('duplicate')) {
      throw new Error(ledgerError.message)
    }
    if (ledgerError) return new Response(JSON.stringify({ received: true }), { status: 200, headers: corsHeaders })

    if (eventType === 'transaction.completed') {
      const data = payload.data || {}
      const customData = data.custom_data || data.customData || {}
      const organizationId = customData.organization_id
      const planId = customData.plan_id
      if (organizationId && planId) {
        const { data: plan, error: planError } = await supabase
          .from('plans')
          .select('id,is_active')
          .eq('id', planId)
          .eq('is_active', true)
          .maybeSingle()
        if (planError) throw planError
        if (plan) {
          const { error: assignmentError } = await supabase.rpc('set_paddle_organization_plan', {
            target_org: organizationId,
            target_plan: planId,
            paddle_subscription_id: data.subscription_id || null,
            paddle_customer_id: data.customer_id || null,
            payer: customData.user_id || null,
          })
          if (assignmentError) throw assignmentError
        }
      }
    }

    if ([
      'subscription.created',
      'subscription.activated',
      'subscription.updated',
      'subscription.canceled',
    ].includes(eventType)) {
      const data = payload.data || {}
      const customData = data.custom_data || data.customData || {}
      const organizationId = customData.organization_id
      const planId = customData.plan_id
      const subscriptionId = data.id || data.subscription_id || null
      const customerId = data.customer_id || data.customerId || null
      const status = data.status || null
      const billingCycle = data.billing_cycle || data.billingCycle || null
      const billingInterval = billingCycle?.interval === 'year'
        ? 'ANNUALLY'
        : billingCycle?.interval === 'month'
          ? 'MONTHLY'
          : null
      const scheduledChange = data.scheduled_change || data.scheduledChange || null

      if (organizationId) {
        const update = {
          paddle_subscription_id: subscriptionId,
          paddle_customer_id: customerId,
          paddle_subscription_status: status,
          paddle_billing_interval: billingInterval,
          paddle_scheduled_change_action: scheduledChange?.action || null,
          paddle_scheduled_change_effective_at: scheduledChange?.effective_at || scheduledChange?.effectiveAt || null,
        }
        if (planId) update.plan_id = planId
        const { error: updateError } = await supabase
          .from('organization_plan_assignments')
          .update(update)
          .eq('organization_id', organizationId)
        if (updateError) throw updateError
      } else if (subscriptionId) {
        const { error: updateError } = await supabase
          .from('organization_plan_assignments')
          .update({
            paddle_subscription_status: status,
            paddle_billing_interval: billingInterval,
            paddle_scheduled_change_action: scheduledChange?.action || null,
            paddle_scheduled_change_effective_at: scheduledChange?.effective_at || scheduledChange?.effectiveAt || null,
          })
          .eq('paddle_subscription_id', subscriptionId)
        if (updateError) throw updateError
      }
    }

    return new Response(JSON.stringify({ received: true }), { status: 200, headers: corsHeaders })
  } catch (error) {
    console.error('Paddle webhook processing failed')
    return new Response('Webhook processing failed', { status: 500, headers: corsHeaders })
  }
})
