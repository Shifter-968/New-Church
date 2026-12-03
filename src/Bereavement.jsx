import React, { useEffect, useState } from 'react'
import { supabase } from './supabase'
import ActionLabel from './ActionLabel'

const emptyContact = () => ({ name: '', relationship: '' })

export function BereavementAccess({ orgId, status, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  async function change() {
    if (busy || !status) return
    setBusy(true); setError(''); setMessage('')
    try {
      const { error: saveError } = await supabase.rpc('set_bereavement_access', { target_org: orgId, enabled: !status.enabled })
      if (saveError) throw saveError
      await onChanged()
      setMessage('Bereavement access updated.')
    } catch (err) { setError(err.message || 'Unable to update bereavement access.') }
    finally { setBusy(false) }
  }
  return <section className="directory-card my-card"><h2>Bereavement policy access</h2>
    <p>Only the platform owner can enable this feature. Family lists are private to the submitting member and organization administrators.</p>
    {error && <div className="notice notice-error" role="alert">{error}</div>}{message && <div className="notice" role="status">{message}</div>}
    <button className="button button-outline" disabled={!status || busy} onClick={change}><ActionLabel busy={busy} pending="Saving…">{status?.enabled ? 'Disable bereavement access' : 'Enable bereavement access'}</ActionLabel></button>
  </section>
}

export default function Bereavement({ orgId, status }) {
  const [records, setRecords] = useState([])
  const [contacts, setContacts] = useState([emptyContact()])
  const [editing, setEditing] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true); setLoadFailed(false); setError('')
    supabase.rpc('bereavement_records', { target_org: orgId }).then(({ data, error: loadError }) => {
      if (!active) return
      if (loadError) { setLoadFailed(true); setError(`Unable to load lists: ${loadError.message}`) }
      else setRecords(data)
      setLoading(false)
    }).catch((err) => { if (active) { setLoadFailed(true); setError(`Unable to load lists: ${err.message}`); setLoading(false) } })
    return () => { active = false }
  }, [orgId, revision])
  const mine = records.some((record) => record.is_mine)
  function edit(record) {
    setEditing(record.id); setContacts(record.contacts.map((contact) => ({ ...contact }))); setMessage('')
  }
  function cancel() { setEditing(null); setContacts([emptyContact()]) }
  async function save(event) {
    event.preventDefault()
    if (busy) return
    if (!editing && !window.confirm('Submit this list? You cannot edit or delete it afterwards. Contact an organization administrator for corrections.')) return
    setBusy(true); setError(''); setMessage('')
    try {
      const familyContacts = contacts.map(({ name, relationship }) => ({ name: name.trim(), relationship: relationship.trim() }))
      const { error: saveError } = editing
        ? await supabase.rpc('correct_bereavement_list', { target_list: editing, family_contacts: familyContacts })
        : await supabase.rpc('submit_bereavement_list', { target_org: orgId, family_contacts: familyContacts })
      if (saveError) throw saveError
      cancel(); setMessage(editing ? 'Correction saved.' : 'Your list is submitted and locked.')
      setRevision((value) => value + 1)
    } catch (err) { setError(`${err.message || 'Unable to save the list.'} Refresh before retrying if the connection was interrupted.`) }
    finally { setBusy(false) }
  }
  const showForm = !loading && !loadFailed && (Boolean(editing) || (status.can_submit && !mine))
  return <section className="directory-card my-card"><h2>Bereavement policy</h2>
    <p>List close family members you may wish the church to assist with in a bereavement. Once submitted, only an organization administrator can correct it; there is no delete option.</p>
    {error && <div className="notice notice-error" role="alert">{error}</div>}{message && <div className="notice" role="status">{message}</div>}
    {loading ? <p>Loading lists…</p> : records.length === 0 ? <p>No submitted lists yet.</p> : <div className="my-list">{records.map((record) => <article className="my-list-item" key={record.id}><div>
      <strong>{record.is_mine ? 'Your submitted list' : record.member_name}</strong>
      <ul>{record.contacts.map((contact, index) => <li key={index}>{contact.name} — {contact.relationship}</li>)}</ul>
    </div>{status.can_manage && <button className="text-button" disabled={busy} onClick={() => edit(record)}>Correct list</button>}</article>)}</div>}
    {showForm && <form className="my-form" onSubmit={save}><h3>{editing ? 'Correct submitted list' : 'Your family list'}</h3>
      {contacts.map((contact, index) => <div className="form-grid" key={index}>
        <label>Full name<input required maxLength={100} value={contact.name} onChange={(event) => setContacts((current) => current.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} /></label>
        <label>Relationship<input required maxLength={100} value={contact.relationship} onChange={(event) => setContacts((current) => current.map((item, i) => i === index ? { ...item, relationship: event.target.value } : item))} /></label>
        {contacts.length > 1 && <button type="button" className="text-button" onClick={() => setContacts((current) => current.filter((_, i) => i !== index))}>Remove row</button>}
      </div>)}
      <div className="my-item-actions">{contacts.length < 20 && <button type="button" className="button button-outline" onClick={() => setContacts((current) => [...current, emptyContact()])}>Add family member</button>}
        <button className="button button-dark" disabled={busy}><ActionLabel busy={busy} pending="Saving…">{editing ? 'Save correction' : 'Submit and lock list'}</ActionLabel></button>
        {editing && <button type="button" className="button button-outline" disabled={busy} onClick={cancel}>Cancel</button>}</div>
    </form>}
  </section>
}
