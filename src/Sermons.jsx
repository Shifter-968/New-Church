import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import ActionLabel from './ActionLabel'
import './sermons.css'

const types = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm',
}
const bucket = 'sermons'
const maxBytes = 50 * 1024 * 1024

export function SermonAccess({ orgId, status, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  async function change() {
    if (busy || !status) return
    setBusy(true); setError(''); setMessage('')
    try {
      const { error: saveError } = await supabase.rpc('set_sermons_access', { target_org: orgId, enabled: !status.enabled })
      if (saveError) throw saveError
      await onChanged()
      setMessage('Sermon access updated.')
    } catch (err) { setError(err.message || 'Unable to update sermon access.') }
    finally { setBusy(false) }
  }
  return <section className="directory-card my-card"><h2>Sermon library access</h2>
    <p>Only the platform owner can enable this library. When enabled, signed-in church members and visitors can play and download its sermons.</p>
    {error && <div className="notice notice-error" role="alert">{error}</div>}{message && <div className="notice" role="status">{message}</div>}
    <button className="button button-outline" disabled={!status || busy} onClick={change}><ActionLabel busy={busy} pending="Saving…">{status?.enabled ? 'Disable sermon access' : 'Enable sermon access'}</ActionLabel></button>
  </section>
}

export default function Sermons({ orgId, status, assignments, branches, orgAdmin }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [branch, setBranch] = useState('')
  const [file, setFile] = useState(null)
  const [editing, setEditing] = useState(null)
  const [playing, setPlaying] = useState(null)
  const manageAssignments = assignments.filter((item) => item.roles?.permissions?.includes('sermons.manage'))
  const canManageScope = (id) => orgAdmin || manageAssignments.some((item) => !item.branch_id || item.branch_id === id)
  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase.rpc('list_sermons', { target_org: orgId })
    if (loadError) throw loadError
    setItems(data)
  }, [orgId])
  useEffect(() => {
    let active = true
    load().catch((err) => { if (active) setError(`Unable to load sermons: ${err.message}`) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [load])

  async function run(key, operation, success) {
    if (busy) return
    setBusy(key); setError(''); setMessage('')
    try {
      await operation()
      setMessage(success)
      try { await load() } catch (err) { setError(`Saved, but the library could not be refreshed: ${err.message}`) }
    } catch (err) {
      setError(`${err.message || 'Unable to complete the operation.'} Refresh the library before retrying if the connection was interrupted.`)
      try { await load() } catch (refreshError) { setError(`Operation failed: ${err.message}; refresh failed: ${refreshError.message}`) }
    } finally { setBusy('') }
  }
  async function upload(event) {
    event.preventDefault()
    const extension = file?.name.split('.').pop().toLowerCase()
    const contentType = extension === 'webm' && file?.type === 'audio/webm' ? 'audio/webm' : types[extension]
    if (!file || !contentType || file.size === 0 || file.size > maxBytes || file.name.length > 200) {
      setError('Choose an MP3, M4A, OGG, MP4 or WebM file up to 50 MB, with a filename up to 200 characters.'); return
    }
    if (!branch) { setError('Choose a management scope.'); return }
    await run('upload', async () => {
      const { data: id, error: startError } = await supabase.rpc('start_sermon', {
        target_org: orgId, target_branch: branch === 'all' ? null : branch, sermon_title: title,
        sermon_description: description, original_name: file.name, content_type: contentType,
      })
      if (startError) throw startError
      const { error: uploadError } = await supabase.storage.from(bucket).upload(id, file, { contentType, upsert: false })
      if (uploadError) throw new Error(`Upload did not complete: ${uploadError.message}. Discard the pending item before trying again.`)
      const { error: finishError } = await supabase.rpc('finish_sermon', { target_sermon: id })
      if (finishError) throw new Error(`File uploaded but not published: ${finishError.message}. Use Finish upload on the pending item.`)
      setTitle(''); setDescription(''); setFile(null)
      event.target.reset()
    }, 'Sermon uploaded and published.')
  }
  async function finish(item) {
    await run(item.id, async () => {
      const { error: finishError } = await supabase.rpc('finish_sermon', { target_sermon: item.id })
      if (finishError) throw finishError
    }, 'Sermon published.')
  }
  async function remove(item) {
    if (!window.confirm(`Remove "${item.title}" and its media? Previously issued links may remain usable until they expire.`)) return
    await run(item.id, async () => {
      const { error: prepareError } = await supabase.rpc('prepare_sermon_removal', { target_sermon: item.id })
      if (prepareError) throw prepareError
      const { error: removeError } = await supabase.storage.from(bucket).remove([item.id])
      if (removeError) throw removeError
      const { error: finishError } = await supabase.rpc('finish_sermon_removal', { target_sermon: item.id })
      if (finishError) throw finishError
      if (playing?.id === item.id) setPlaying(null)
    }, 'Sermon removed.')
  }
  async function saveEdit(event) {
    event.preventDefault()
    await run(editing.id, async () => {
      const { error: editError } = await supabase.rpc('edit_sermon', { target_sermon: editing.id, sermon_title: editing.title, sermon_description: editing.description })
      if (editError) throw editError
      setEditing(null)
    }, 'Sermon details saved.')
  }
  async function openMedia(item, download) {
    if (busy) return
    setBusy(item.id); setError(''); setMessage('')
    try {
      const options = download ? { download: item.file_name } : undefined
      const { data, error: urlError } = await supabase.storage.from(bucket).createSignedUrl(item.id, 3600, options)
      if (urlError) throw urlError
      if (!data?.signedUrl) throw new Error('The media link was not returned.')
      if (download) {
        const link = document.createElement('a'); link.href = data.signedUrl; link.rel = 'noopener'; link.click()
      } else setPlaying({ id: item.id, url: data.signedUrl })
    } catch (err) { setError(err.message || 'Unable to open the sermon.') }
    finally { setBusy('') }
  }
  return <div className="sermon-layout">
    <section className="directory-card my-card"><h2>Sermon library</h2>
      <p>Listen, watch or download sermons shared by your church. Media links expire after one hour; open the sermon again if playback stops.</p>
      {error && <div className="notice notice-error" role="alert">{error}</div>}{message && <div className="notice" role="status">{message}</div>}
      {loading ? <p>Loading sermons…</p> : items.length === 0 ? <p>No sermons have been published yet.</p> : <div className="sermon-list">{items.map((item) => <article className="sermon-item" key={item.id}>
        <div><span className="sermon-tag">{item.media_type.startsWith('audio/') ? 'Audio' : 'Video'}{item.state !== 'published' ? ` · ${item.state}` : ''}</span><h3>{item.title}</h3>
          {item.description && <p className="sermon-description">{item.description}</p>}
          <small>{item.branch_id ? branches.find((value) => value.id === item.branch_id)?.name || 'Branch sermon' : 'Church-wide'} · {new Date(item.created_at).toLocaleDateString()}</small></div>
        {playing?.id === item.id && (item.media_type.startsWith('audio/') ? <audio controls src={playing.url} /> : <video controls playsInline src={playing.url} />)}
        <div className="my-item-actions">{item.state === 'published' && <><button className="button button-outline" disabled={Boolean(busy)} onClick={() => openMedia(item, false)}>Play</button><button className="button button-outline" disabled={Boolean(busy)} onClick={() => openMedia(item, true)}>Download</button></>}
          {item.can_manage && item.state === 'published' && <button className="text-button" disabled={Boolean(busy)} onClick={() => setEditing({ id: item.id, title: item.title, description: item.description })}>Edit details</button>}
          {item.can_manage && item.state === 'uploading' && item.is_uploader && <button className="text-button" disabled={Boolean(busy)} onClick={() => finish(item)}>Finish upload</button>}
          {item.can_manage && <button className="text-button" disabled={Boolean(busy)} onClick={() => remove(item)}><ActionLabel busy={busy === item.id} pending="Working…">{item.state === 'deleting' ? 'Retry removal' : item.state === 'uploading' ? 'Discard upload' : 'Remove'}</ActionLabel></button>}
        </div>
        {item.state === 'uploading' && <p>Unfinished upload: finish it if the file arrived, or discard and upload again.</p>}
        {item.state === 'deleting' && <p>Removal is incomplete; retry it to finish cleanup.</p>}
        {editing?.id === item.id && <form className="my-form" onSubmit={saveEdit}>
          <label>Title<input required maxLength={200} value={editing.title} onChange={(event) => setEditing({ ...editing, title: event.target.value })} /></label>
          <label>Description<textarea maxLength={2000} value={editing.description} onChange={(event) => setEditing({ ...editing, description: event.target.value })} /></label>
          <div className="my-item-actions"><button className="button button-dark" disabled={Boolean(busy)}>Save details</button><button type="button" className="button button-outline" onClick={() => setEditing(null)}>Cancel</button></div>
        </form>}
      </article>)}</div>}
    </section>
    {status.can_manage && <section className="directory-card my-card"><h2>Upload a sermon</h2>
      <p>Upload only media your church has permission to share. All assigned church users can view published sermons, regardless of branch. Maximum 50 MB per file; your Supabase project may impose a lower limit.</p>
      <form className="my-form" onSubmit={upload}><label>Title<input required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>Description<textarea maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <label>Management scope<select required value={branch} onChange={(event) => setBranch(event.target.value)}><option value="">Select scope</option>{canManageScope(null) && <option value="all">Entire church</option>}{branches.filter((item) => canManageScope(item.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Audio or video file<input type="file" accept=".mp3,.m4a,.ogg,.mp4,.webm" required onChange={(event) => setFile(event.target.files?.[0] || null)} /></label>
        <button className="button button-dark" disabled={Boolean(busy)}><ActionLabel busy={busy === 'upload'} pending="Uploading…">Upload sermon</ActionLabel></button>
      </form></section>}
  </div>
}
