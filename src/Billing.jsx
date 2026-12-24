import React, { useEffect, useState } from 'react'
import { CalendarDays, Check, Clock3, CreditCard, ShieldCheck } from 'lucide-react'
import { supabase } from './supabase'
import ActionLabel from './ActionLabel'
import { initializePaddle } from '@paddle/paddle-js'

function localDateInput() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function displayDate(value) {
  if (!value) return '—'
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(year, month - 1, day))
}

function price(plan) {
  return `${plan.currency} ${Number(plan.price).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function billingPrice(plan, cycle) {
  const monthly = Number(plan.price)
  const annual = monthly * 10
  return cycle === 'ANNUALLY'
    ? `${plan.currency} ${annual.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `${plan.currency} ${monthly.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function Usage({ label, used, limit }) {
  const percentage = limit == null ? 0 : Math.min(100, Math.round(used / limit * 100))
  return <div className="billing-usage">
    <div><strong>{label}</strong><span>{used.toLocaleString()} used {limit == null ? '· Unlimited' : `of ${Number(limit).toLocaleString()}`}</span></div>
    {limit != null && <div className="billing-progress" role="progressbar" aria-valuenow={percentage} aria-valuemin="0" aria-valuemax="100"><span style={{ width: `${percentage}%` }} /></div>}
  </div>
}

export default function Billing({ orgId, owner = false, canAdmin = false, onEntitlementChanged }) {
  const [summary, setSummary] = useState(null)
  const [plans, setPlans] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const [paddle, setPaddle] = useState(null)
  const [paidOn, setPaidOn] = useState(localDateInput)
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [entitlement, setEntitlement] = useState(null)
  const [selectedPlanId, setSelectedPlanId] = useState('')
  const [billingCycle, setBillingCycle] = useState('MONTHLY')
  const [storageUsage, setStorageUsage] = useState(null)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      const [billingResult, plansResult, entitlementResult, storageResult] = await Promise.all([
        supabase.rpc('church_plan_billing_summary', { target_org: orgId }),
        supabase.from('plans').select('id,name,description,price,currency,billing_period,free_trial_days,grace_period_days,max_branches,max_members,max_visitors,max_users,max_storage_gb,max_ai_tokens_per_month,max_ai_images_per_month,paddle_product_id,paddle_price_id,paddle_monthly_price_id,paddle_annual_price_id,features,include_support,include_analytics,include_advanced_reporting,include_integrations').eq('is_active', true).order('price'),
        supabase.rpc('church_plan_entitlement', { target_org: orgId }).maybeSingle(),
        supabase.rpc('church_storage_usage', { target_org: orgId }).maybeSingle(),
      ])
      if (!active) return
      if (billingResult.error || plansResult.error || entitlementResult.error) {
        setError(`Unable to load billing details: ${(billingResult.error || plansResult.error || entitlementResult.error).message}`)
      } else {
        const current = billingResult.data?.[0] || null
        setSummary(current)
        setPlans(plansResult.data)
        setEntitlement(entitlementResult.data)
        setStorageUsage(storageResult.error ? null : storageResult.data)
        setSelectedPlanId((currentId) => currentId || entitlementResult.data?.plan_id || plansResult.data[0]?.id || '')
        setAmount(current ? String(current.price) : '')
      }
      setLoading(false)
    }
    load().catch((err) => { if (active) { setError(`Unable to load billing details: ${err.message}`); setLoading(false) } })
    return () => { active = false }
  }, [orgId, revision])

  useEffect(() => {
    const token = import.meta.env.VITE_PADDLE_CLIENT_TOKEN
    const environment = import.meta.env.VITE_PADDLE_ENV || 'sandbox'
    if (!token) return
    initializePaddle({ token, environment }).then((instance) => {
      if (instance) setPaddle(instance)
    }).catch(() => setPaddle(null))
  }, [])

  async function openCheckout(plan) {
    const priceId = billingCycle === 'ANNUALLY'
      ? (plan.paddle_annual_price_id || plan.paddle_price_id)
      : (plan.paddle_monthly_price_id || plan.paddle_price_id)
    if (!paddle || !priceId) {
      setError('Paddle checkout is not configured for this plan yet.')
      return
    }
    const { data: sessionData } = await supabase.auth.getSession()
    paddle.Checkout.open({
      items: [{ priceId, quantity: 1 }],
      customer: sessionData?.session?.user?.email
        ? { email: sessionData.session.user.email }
        : undefined,
      customData: {
        organization_id: orgId,
        plan_id: plan.id,
        user_id: sessionData?.session?.user?.id,
      },
      settings: {
        variant: 'one-page',
        successUrl: `${window.location.origin}/?checkout=success`,
      },
    })
  }

  async function recordPayment(event) {
    event.preventDefault()
    if (busy || !summary) return
    setBusy(true); setError(''); setNotice('')
    try {
      const { error: saveError } = await supabase.rpc('record_organization_plan_payment', {
        target_org: orgId, paid_on: paidOn, amount: Number(amount), reference: reference.trim(),
      })
      if (saveError) throw saveError
      setRevision((value) => value + 1)
      setReference('')
      setNotice('Payment recorded and the next due date updated.')
      if (typeof onEntitlementChanged === 'function') await onEntitlementChanged()
    } catch (err) {
      setError(err.message || 'Unable to record the payment.')
    } finally { setBusy(false) }
  }

  const status = summary ? (summary.plan_active ? summary.billing_status : 'inactive') : ''
  return <section className="billing-screen">
    {error && <div className="notice notice-error" role="alert">{error}</div>}
    {notice && <div className="notice" role="status"><Check size={16} /> {notice}</div>}
    {loading ? <p className="loading">Loading billing information…</p> : <>
      {summary ? <article className="directory-card billing-current">
        <div className="billing-heading"><div><span className="section-kicker">CURRENT SUBSCRIPTION</span><h2>{summary.plan_name}</h2><p>{price(summary)} / {summary.billing_period === 'MONTHLY' ? 'month' : 'year'}</p></div><span className={`billing-status ${status}`}><span />{status === 'trial' ? 'Free trial' : status === 'grace' ? 'Grace period' : status === 'expired' ? 'Expired' : status === 'inactive' ? 'Inactive plan' : 'Active'}</span></div>
        <div className="billing-dates">
          {status === 'trial' ? <div><Clock3 size={18} /><span><strong>{Math.max(0, summary.trial_end_date ? Math.ceil((new Date(`${summary.trial_end_date}T00:00:00Z`) - new Date(`${localDateInput()}T00:00:00Z`)) / 86400000) : 0)} days</strong><small>left in trial</small></span></div>
            : <div><CalendarDays size={18} /><span><strong>{summary.days_to_due} days</strong><small>until payment is due</small></span></div>}
          <div><CalendarDays size={18} /><span><strong>{displayDate(summary.next_payment_due_date)}</strong><small>next payment due</small></span></div>
          <div><Clock3 size={18} /><span><strong>{summary.grace_days_remaining} days</strong><small>{status === 'grace' ? `grace ends ${displayDate(summary.grace_period_end_date)}` : status === 'expired' ? `grace ended ${displayDate(summary.grace_period_end_date)}` : `grace period: ${summary.grace_period_days} days`}</small></span></div>
        </div>
        <div className="billing-usage-grid">
          <Usage label="Active members" used={summary.active_members} limit={summary.max_members} />
          <Usage label="Visitors" used={summary.visitors} limit={summary.max_visitors} />
          <Usage label="Branches" used={summary.branches} limit={summary.max_branches} />
          <Usage label="Active accounts" used={summary.active_users} limit={summary.max_users} />
          {storageUsage && <Usage label="Storage" used={Math.round(storageUsage.used_bytes / 1048576)} limit={storageUsage.limit_bytes == null ? null : Math.round(storageUsage.limit_bytes / 1048576)} />}
        </div>
        <p className="billing-footnote">Included features: {[summary.include_support && 'Support', summary.include_analytics && 'Analytics', summary.include_advanced_reporting && 'Advanced reporting', summary.include_integrations && 'Integrations', ...(summary.features || [])].filter(Boolean).join(' · ') || 'Standard plan features'}</p>
        <p className="billing-footnote">Member, branch, account, AI, and storage limits are enforced by AfriChurch. Grace begins after the payment due date and ends on the displayed grace-period date.</p>
        {summary.last_payment_at && <p className="billing-last-payment">Last payment: {displayDate(summary.last_payment_at)} · {summary.currency} {Number(summary.last_payment_amount).toFixed(2)} · Reference: {summary.last_payment_reference}</p>}
        {owner && <form className="billing-payment-form" onSubmit={recordPayment}>
          <h3><CreditCard size={18} /> Record a manually verified payment</h3>
          <p>Only record a payment after verifying it outside AfriChurch. This does not charge the church.</p>
          <div className="form-grid"><label>Payment date<input type="date" max={localDateInput()} value={paidOn} onChange={(event) => setPaidOn(event.target.value)} required /></label><label>Amount ({summary.currency})<input type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label></div>
          <label>Payment reference<input maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} required /></label>
          <button className="button button-dark" disabled={busy} aria-busy={busy}><ActionLabel busy={busy} pending="Recording…">Record payment</ActionLabel></button>
        </form>}
      </article> : <div className="directory-card billing-current"><span className="stat-icon mint"><ShieldCheck size={19} /></span><h2>No plan is assigned</h2><p>Contact the platform owner to assign a plan to this church.</p></div>}

      <div className="billing-plans-heading"><div><span className="section-kicker">CHOOSE YOUR PLAN</span><h2>Available plans</h2><p>Select a plan and billing cycle before subscribing.</p></div>
        <div className="billing-cycle-toggle" role="group" aria-label="Billing cycle">
          <button type="button" className={billingCycle === 'MONTHLY' ? 'active' : ''} onClick={() => setBillingCycle('MONTHLY')}>Monthly</button>
          <button type="button" className={billingCycle === 'ANNUALLY' ? 'active' : ''} onClick={() => setBillingCycle('ANNUALLY')}>Annual <span>Save 16.7%</span></button>
        </div>
      </div>
      {entitlement && !entitlement.allowed && <div className="notice notice-error" role="alert"><ShieldCheck size={16} />{entitlement.message}</div>}
      {plans.length ? <>
        <div className="plan-list billing-plan-grid">{plans.map((plan) => <button type="button" className={`directory-card plan-card plan-select ${selectedPlanId === plan.id ? 'selected' : ''}`} key={plan.id} onClick={() => setSelectedPlanId(plan.id)} aria-pressed={selectedPlanId === plan.id}>
          <span className="plan-card-top"><h3>{plan.name}</h3>{summary?.plan_id === plan.id && <span className="status active"><span />Current</span>}</span>
          <p>{plan.description || 'No description provided.'}</p>
          <div className="plan-price">{billingPrice(plan, billingCycle)} <small>/ {billingCycle === 'MONTHLY' ? 'month' : 'year'}</small></div>
          {billingCycle === 'ANNUALLY' && <div className="annual-savings">Pay 10 months instead of 12</div>}
          <div className="plan-limits">{[['max_branches', 'branches'], ['max_members', 'members'], ['max_storage_gb', 'GB storage'], ['max_users', 'accounts']].map(([key, label]) => <span key={key}>{plan[key] == null ? 'Unlimited' : Number(plan[key]).toLocaleString()} {label}</span>)}</div>
        </button>)}</div>
        {selectedPlanId && (() => {
          const plan = plans.find((item) => item.id === selectedPlanId)
          if (!plan) return null
          return <article className="directory-card selected-plan-details">
            <div className="billing-heading"><div><span className="section-kicker">SELECTED PLAN</span><h2>{plan.name}</h2><p>{plan.description || 'No description provided.'}</p></div><div className="plan-price">{billingPrice(plan, billingCycle)} <small>/ {billingCycle === 'MONTHLY' ? 'month' : 'year'}</small></div></div>
            <div className="selected-plan-features"><div><strong>Includes</strong><p>{[plan.include_support && 'Platform support', plan.include_analytics && 'Analytics', plan.include_advanced_reporting && 'Advanced reporting', plan.include_integrations && 'Integrations', ...(plan.features || [])].filter(Boolean).join(' · ') || 'Standard plan features'}</p></div><div><strong>AI allowance</strong><p>{plan.max_ai_tokens_per_month == null ? 'Unlimited AI tokens' : `${Number(plan.max_ai_tokens_per_month).toLocaleString()} AI tokens per month`} · {plan.max_ai_images_per_month == null ? 'Unlimited AI images' : `${Number(plan.max_ai_images_per_month).toLocaleString()} AI images per month`}</p></div></div>
            <div className="selected-plan-features"><div><strong>Storage allowance</strong><p>{plan.max_storage_gb == null ? 'Unlimited storage' : `${Number(plan.max_storage_gb)} GB`}{storageUsage?.used_bytes != null ? ` · ${Math.round(storageUsage.used_bytes / 1048576)} MB currently used` : ''}</p></div><div><strong>Support</strong><p>{plan.name === 'Community' ? '72-hour first response · 3-day grace period' : plan.name === 'Growth' ? '48-hour first response · 6-day grace period' : '24-hour first response · 10-day grace period'}</p></div></div>
            {(owner || canAdmin) && <button className="button button-dark" disabled={busy || !paddle || !(billingCycle === 'ANNUALLY' ? (plan.paddle_annual_price_id || plan.paddle_price_id) : (plan.paddle_monthly_price_id || plan.paddle_price_id))} onClick={() => openCheckout(plan)}><CreditCard size={15} /> {summary?.plan_id === plan.id ? 'Manage subscription' : 'Subscribe securely with Paddle'}</button>}
            {!paddle && <p className="billing-footnote">Paddle checkout is not configured in this deployment yet.</p>}
          </article>
        })()}
      </> : <p>No active plans are available.</p>}
    </>}
  </section>
}
