import React, { useEffect, useState } from 'react'
import { Building2, Pencil, Trash2 } from 'lucide-react'
import { supabase } from './supabase'
import ActionLabel from './ActionLabel'

export default function ManageOrganizations({ organizations, onChanged }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState(null)
  const [name, setName] = useState('')

  async function load() {
    setLoading(true)
    setError('')
    const { data, error: loadError } = await supabase
      .from('organizations')
      .select('id,name,is_discoverable,allow_member_registration,allow_visitor_registration,bereavement_enabled,sermons_enabled,created_at')
      .order('name')
    if (loadError) setError(loadError.message)
    else setRows(data || [])
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [organizations])

  function startEdit(row) {
    setEditing(row)
    setName(row.name)
    setError('')
    setNotice('')
  }

  async function saveEdit(event) {
    event.preventDefault()
    if (!editing || busy) return
    setBusy(editing.id)
    setError('')
    setNotice('')
    try {
      const { error: updateError } = await supabase.rpc('update_platform_organization', {
        target_org: editing.id,
        target_name: name.trim(),
      })
      if (updateError) throw updateError
      setNotice('Organization updated.')
      setEditing(null)
      await Promise.all([load(), onChanged()])
    } catch (err) {
      setError(err.message || 'Unable to update the organization.')
    } finally {
      setBusy('')
    }
  }

  async function remove(row) {
    if (busy) return
    if (!window.confirm(`Permanently delete "${row.name}" and all of its members, branches, reports, events and other data? This cannot be undone.`)) return
    if (!window.confirm(`Confirm deletion of "${row.name}". No recovery is available after this action.`)) return
    setBusy(row.id)
    setError('')
    setNotice('')
    try {
      const { error: deleteError } = await supabase.rpc('delete_platform_organization', { target_org: row.id })
      if (deleteError) throw deleteError
      setNotice(`${row.name} was deleted permanently.`)
      await Promise.all([load(), onChanged()])
    } catch (err) {
      setError(err.message || 'Unable to delete the organization.')
    } finally {
      setBusy('')
    }
  }

  if (loading) return <p className="loading">Loading organizations…</p>

  return <section className="manage-organizations">
    {error && <div className="notice notice-error" role="alert">{error}</div>}
    {notice && <div className="notice" role="status">{notice}</div>}
    {!rows.length ? <div className="empty-workspace"><span className="empty-icon"><Building2 size={24} /></span><h2>No organizations</h2><p>Create a church workspace to begin.</p></div> :
      <div className="organization-list">{rows.map((row) => <article className="directory-card organization-card" key={row.id}>
        <div>
          <span className={`status ${row.is_discoverable ? 'active' : 'inactive'}`}><span />{row.is_discoverable ? 'Discoverable' : 'Hidden'}</span>
          {editing?.id === row.id ? <form className="organization-edit-form" onSubmit={saveEdit}>
            <label>Organization name<input value={name} minLength={2} maxLength={120} required autoFocus onChange={(event) => setName(event.target.value)} /></label>
            <div className="my-item-actions">
              <button type="button" className="button button-outline" disabled={Boolean(busy)} onClick={() => setEditing(null)}>Cancel</button>
              <button className="button button-dark" disabled={Boolean(busy)}><ActionLabel busy={busy === row.id} pending="Saving…">Save</ActionLabel></button>
            </div>
          </form> : <h3>{row.name}</h3>}
          <p>Member registration: {row.allow_member_registration ? 'On' : 'Off'} · Visitor registration: {row.allow_visitor_registration ? 'On' : 'Off'}</p>
          <small>Created {row.created_at ? new Date(row.created_at).toLocaleDateString() : '—'}</small>
        </div>
        {editing?.id !== row.id && <div className="organization-actions">
          <button className="text-button" disabled={Boolean(busy)} onClick={() => startEdit(row)}><Pencil size={14} /> Edit</button>
          <button className="text-button danger-text" disabled={Boolean(busy)} onClick={() => remove(row)}><Trash2 size={14} /><ActionLabel busy={busy === row.id} pending="Deleting…">Delete</ActionLabel></button>
        </div>}
      </article>)}</div>}
  </section>
}
