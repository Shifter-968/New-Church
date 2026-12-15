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

function TrendChart({ rows }) {
  const series = [
    ['member_records_created', 'Members', '#668b6f'],
    ['visitor_records_created', 'Visitors', '#d1a26d'],
    ['attendance_checkins', 'Attendance', '#9d91bd'],
  ]
  const values = rows.flatMap((row) => series.map(([key]) => Number(row[key])).filter((value) => Number.isFinite(value)))
  const max = Math.max(1, ...values)
  return <div className="assistant-chart" aria-label="Monthly trend infographic">
    {series.map(([key, label, color]) => <div className="assistant-chart-row" key={key}>
      <strong>{label}</strong>
      <div>{rows.map((row) => <span key={`${key}-${row.month}`} title={`${row.month}: ${row[key] ?? 'suppressed'}`} style={{ height: `${row[key] == null ? 4 : Math.max(8, Math.round((Number(row[key]) / max) * 42))}px`, background: color }} />)}</div>
    </div>)}
    <small>{rows.map((row) => row.month).join(' · ')}</small>
  </div>
}

export default function Assistant({ orgId, canAdmin }) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [plugin, setPlugin] = useState('chat')
  function downloadDocument(text) {
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'africhurch-document.md'
    link.click()
    URL.revokeObjectURL(url)
  }
  function downloadImage(base64) {
    const link = document.createElement('a')
    link.href = `data:image/png;base64,${base64}`
    link.download = 'africhurch-image.png'
    link.click()
  }
  async function sendMessage(event) {
    event?.preventDefault()
    const text = message.trim()
    if (!text || busy) return
    setBusy(true); setError('')
    setMessages((current) => [...current, { role: 'user', text }])
    setMessage('')
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('ai-assistant', {
        body: {
          organization_id: orgId,
          message: text,
          plugin,
          history: messages.slice(-10).filter((item) => item.text).map((item) => ({
            role: item.role,
            content: item.text,
          })),
        },
      })
      if (invokeError) {
        let detail = ''
        if (invokeError.context instanceof Response) {
          try { detail = (await invokeError.context.json()).error || '' } catch { detail = '' }
        }
        throw new Error(detail || invokeError.message || 'Assistant request failed.')
      }
      if (typeof data?.answer !== 'string' || !data.answer.trim()) throw new Error('The assistant returned an empty answer.')
      setMessages((current) => [...current, {
        role: 'assistant',
        text: data.answer,
        document: Boolean(data.document),
        documentText: data.document ? data.answer : '',
        imageBase64: data.imageBase64 || '',
        chartData: Array.isArray(data.chartData) ? data.chartData : null,
      }])
    } catch (err) { setError(err.message || 'The assistant is unavailable.') }
    finally { setBusy(false) }
  }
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
      <div className="assistant-content"><p>Ask about the workspace or choose a plugin. The assistant can only use information your account is allowed to access.</p>
        <div className="assistant-messages" aria-live="polite">{messages.map((message, index) => <div key={index} className={`assistant-message ${message.role}`}>
          {message.text}
          {message.chartData && <TrendChart rows={message.chartData} />}
          {message.documentText && <button type="button" className="assistant-download" onClick={() => downloadDocument(message.documentText)}>Download document</button>}
          {message.imageBase64 && <button type="button" className="assistant-download" onClick={() => downloadImage(message.imageBase64)}>Download image</button>}
        </div>)}
        {busy && <p>Thinking…</p>}</div>
        {error && <div className="notice notice-error" role="alert">{error}</div>}
        {canAdmin && <div className="assistant-choices">{choices.filter(([topic]) => topic === 'help' || canAdmin).map(([topic, label]) => <button key={topic} disabled={busy} onClick={() => ask(topic, label)}>{label}</button>)}</div>}
        {canAdmin && <div className="assistant-plugins" aria-label="Assistant plugins">
          <button type="button" className={plugin === 'chat' ? 'active' : ''} onClick={() => setPlugin('chat')}>Chat</button>
          <button type="button" className={plugin === 'document' ? 'active' : ''} onClick={() => setPlugin('document')}>Create document</button>
          <button type="button" className={plugin === 'image' ? 'active' : ''} onClick={() => setPlugin('image')}>Create image</button>
        </div>}
        <form className="assistant-form" onSubmit={sendMessage}>
          <input value={message} onChange={(event) => setMessage(event.target.value)} maxLength={4000} disabled={busy} placeholder={plugin === 'image' ? 'Describe the image...' : plugin === 'document' ? 'Describe the document...' : 'Ask AfriChurch...'} />
          <button type="submit" disabled={busy || !message.trim()} aria-label="Send message">Send</button>
        </form>
        {canAdmin && <small>Analytics and plugin results depend on plan limits. AI answers can be wrong; review them before use.</small>}
      </div>
    </section>}
    <button className="assistant-toggle" aria-label={open ? 'Close assistant' : 'Open assistant'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={21} /> : <MessageCircle size={21} />}</button>
  </div>
}
