import React, { useState } from 'react'
import { MessageCircle, X } from 'lucide-react'
import { supabase } from './supabase'
import './assistant.css'

const choices = [
  ['help', 'Help using AfriChurch'],
  ['membership', 'Explain membership trends'],
  ['visitors', 'Explain visitor trends'],
  ['attendance', 'Explain attendance trends'],
  ['report', 'Draft a leadership report'],
  ['compare', 'Compare trends'],
]

export default function Assistant({ orgId, canAdmin }) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function ask(topic, label) {
    if (busy) return
    setBusy(true); setError('')
    setMessages((current) => [...current, { role: 'user', text: label }])
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('ai-assistant', {
        body: { organization_id: orgId, topic },
      })
      if (invokeError) {
        let detail = ''
        if (invokeError.context instanceof Response) {
          try { detail = (await invokeError.context.json()).error || '' } catch { detail = '' }
        }
        throw new Error(detail || invokeError.message || 'Assistant request failed.')
      }
      if (typeof data?.answer !== 'string' || !data.answer.trim()) throw new Error('The assistant returned an empty answer.')
      setMessages((current) => [...current, { role: 'assistant', text: data.answer }])
    } catch (err) { setError(err.message || 'The assistant is unavailable.') }
    finally { setBusy(false) }
  }
  return <div className="assistant-widget">
    {open && <section className="assistant-panel" aria-label="AfriChurch assistant">
      <header><strong>AfriChurch assistant</strong><button aria-label="Close assistant" onClick={() => setOpen(false)}><X size={18} /></button></header>
      <div className="assistant-content"><p>Choose a question. To protect privacy, free-text questions and personal records are not sent to AI. Counts below five are hidden.</p>
        <div className="assistant-messages" aria-live="polite">{messages.map((message, index) => <div key={index} className={`assistant-message ${message.role}`}>{message.text}</div>)}{busy && <p>Thinking…</p>}</div>
        {error && <div className="notice notice-error" role="alert">{error}</div>}
        <div className="assistant-choices">{choices.filter(([topic]) => topic === 'help' || canAdmin).map(([topic, label]) => <button key={topic} disabled={busy} onClick={() => ask(topic, label)}>{label}</button>)}</div>
        {canAdmin && <small>Analytics questions require an active plan with analytics. AI answers can be wrong; review them before use.</small>}
      </div>
    </section>}
    <button className="assistant-toggle" aria-label={open ? 'Close assistant' : 'Open assistant'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={21} /> : <MessageCircle size={21} />}</button>
  </div>
}
