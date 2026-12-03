import React, { useEffect, useState } from 'react'
import { supabase } from './supabase'

export default function LeadershipReminder({ userId, navigate }) {
  const [item, setItem] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    async function check() {
      try {
        const { data, error: loadError } = await supabase.from('notifications').select('id,message')
          .eq('user_id', userId).eq('title', 'Leadership report deadline').is('read_at', null)
          .order('created_at', { ascending: false }).limit(1)
        if (loadError) throw loadError
        if (active) { setItem(data[0] || null); setError('') }
      } catch (err) { if (active) setError(`Unable to check report reminders: ${err.message}`) }
    }
    check()
    const timer = window.setInterval(check, 30000)
    return () => { active = false; window.clearInterval(timer) }
  }, [userId, revision])
  async function acknowledge(open) {
    if (!item || busy) return
    setBusy(true); setError('')
    try {
      const { data, error: updateError } = await supabase.from('notifications')
        .update({ read_at: new Date().toISOString() }).eq('id', item.id).eq('user_id', userId).is('read_at', null).select('id')
      if (updateError) throw updateError
      if (!data.length) throw new Error('Reminder changed. Refresh and try again.')
      setItem(null); setRevision((value) => value + 1)
      if (open) navigate('leadership-reports')
    } catch (err) { setError(err.message || 'Unable to acknowledge the reminder.') }
    finally { setBusy(false) }
  }
  return <>{error && <div className="notice notice-error" role="alert">{error}</div>}
    {item && <div className="notice" role="status"><span>{item.message}</span>
      <button className="text-button" disabled={busy} onClick={() => acknowledge(true)}>Open reports</button>
      <button className="text-button" disabled={busy} onClick={() => acknowledge(false)}>Dismiss</button>
    </div>}
  </>
}
