import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import ActionLabel from './ActionLabel'

const mimeTypes = {
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv', txt: 'text/plain',
}
const bucket = 'leadership-reports'

function countdown(due, now) {
  const remaining = new Date(due).getTime() - now
  if (remaining <= 0) return 'Deadline passed'
  const minutes = Math.ceil(remaining / 60000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  return `${days}d ${hours}h ${minutes % 60}m remaining`
}

export default function LeadershipReports({ orgId, assignments, branches }) {
  const [deadlines, setDeadlines] = useState([])
  const [reports, setReports] = useState([])
  const [selected, setSelected] = useState('')
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [branch, setBranch] = useState('')
  const [file, setFile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [reportsLoading, setReportsLoading] = useState(false)
  const [reportsFailed, setReportsFailed] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [now, setNow] = useState(Date.now())
  const current = deadlines.find((item) => item.id === selected)
  const mine = reports.find((report) => report.is_mine)
  const managerAssignments = assignments.filter((assignment) => assignment.roles?.permissions?.includes('leadership.deadlines.manage'))
  const canCreateFor = (branchId) => managerAssignments.some((assignment) => !assignment.branch_id || assignment.branch_id === branchId)

  const loadDeadlines = useCallback(async () => {
    const { data, error: loadError } = await supabase.rpc('list_leadership_deadlines', { target_org: orgId })
    if (loadError) throw loadError
    setDeadlines(data)
    setSelected((value) => data.some((item) => item.id === value) ? value : data[0]?.id || '')
  }, [orgId])
  const loadReports = useCallback(async (id) => {
    if (!id) return []
    const { data, error: loadError } = await supabase.rpc('list_leadership_reports', { target_deadline: id })
    if (loadError) throw loadError
    return data
  }, [])
  useEffect(() => {
    let active = true
    loadDeadlines().catch((err) => { if (active) setError(`Unable to load deadlines: ${err.message}`) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [loadDeadlines])
  useEffect(() => {
    let active = true
    setReports([]); setReportsLoading(Boolean(selected)); setReportsFailed(false)
    loadReports(selected).then((data) => { if (active) setReports(data) }).catch((err) => { if (active) { setReportsFailed(true); setError(`Unable to load reports: ${err.message}`) } }).finally(() => { if (active) setReportsLoading(false) })
    return () => { active = false }
  }, [selected, loadReports])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  async function run(key, operation, success) {
    if (busy) return
    setBusy(key); setError(''); setMessage('')
    try {
      await operation()
      setMessage(success)
      try { await loadDeadlines(); setReports(await loadReports(selected)) }
      catch (err) { setError(`Saved, but refresh failed: ${err.message}`) }
    } catch (err) { setError(`${err.message || 'Operation failed.'} If the connection was interrupted, refresh before retrying.`) }
    finally { setBusy('') }
  }
  async function createDeadline(event) {
    event.preventDefault()
    const date = new Date(due)
    if (!due || Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) { setError('Choose a future deadline.'); return }
    await run('deadline', async () => {
      const { error: saveError } = await supabase.rpc('create_leadership_deadline', {
        target_org: orgId, target_branch: branch === 'all' ? null : branch, deadline_title: title, deadline_at: date.toISOString(),
      })
      if (saveError) throw saveError
      setTitle(''); setDue('')
    }, 'Deadline created.')
  }
  async function upload(event) {
    event.preventDefault()
    const ext = file?.name.split('.').pop().toLowerCase()
    if (!file || !mimeTypes[ext] || file.size > 15728640 || file.size === 0) { setError('Choose a PDF, Word, Excel, CSV or text file up to 15 MB.'); return }
    if (mine && file.name !== mine.file_name) { setError(`Choose the original file (${mine.file_name}) or discard the pending upload first.`); return }
    await run('upload', async () => {
      const { error: storageError } = await supabase.rpc('assert_storage_capacity', {
        target_org: orgId,
        additional_bytes: file.size,
      })
      if (storageError) throw storageError
      let id = mine?.id
      if (!id) {
        const { data, error: startError } = await supabase.rpc('start_leadership_report', { target_deadline: selected, original_name: file.name })
        if (startError) throw startError
        id = data
      }
      try {
        const { error: uploadError } = await supabase.storage.from(bucket).upload(id, file, { contentType: mimeTypes[ext], upsert: false })
        if (uploadError) throw uploadError
        const { error: finishError } = await supabase.rpc('finish_leadership_report', { target_report: id })
        if (finishError) throw finishError
        setFile(null)
      } catch (err) {
        try { setReports(await loadReports(selected)) } catch (refreshError) { throw new Error(`${err.message}; also unable to refresh pending upload: ${refreshError.message}`) }
        throw err
      }
    }, 'Report submitted to the deadline creator.')
  }
  async function finishPending(report) {
    await run('finish', async () => {
      const { error: finishError } = await supabase.rpc('finish_leadership_report', { target_report: report.id })
      if (finishError) throw finishError
    }, 'Report submitted.')
  }
  async function discard(report) {
    if (!window.confirm('Discard this unfinished upload?')) return
    await run('discard', async () => {
      const { error: removeError } = await supabase.storage.from(bucket).remove([report.id])
      if (removeError) throw removeError
      const { error: discardError } = await supabase.rpc('discard_pending_leadership_report', { target_report: report.id })
      if (discardError) throw discardError
      setFile(null)
    }, 'Unfinished upload discarded.')
  }
  async function download(report) {
    await run(`download-${report.id}`, async () => {
      const { data, error: downloadError } = await supabase.storage.from(bucket).download(report.id)
      if (downloadError) throw downloadError
      const url = URL.createObjectURL(data)
      const link = document.createElement('a'); link.href = url; link.download = report.file_name; link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, 'Download started. Treat reports as untrusted files.')
  }
  return <div className="my-church-layout"><section className="directory-card my-card"><h2>Leadership reports</h2>
    <p>Reports are private to the submitter and the pastor who created the deadline. Notifications are sent at one day, one hour and one minute before the deadline when the reminder scheduler is running.</p>
    {error && <div className="notice notice-error" role="alert">{error}</div>}{message && <div className="notice" role="status">{message}</div>}
    {loading ? <p>Loading deadlines…</p> : deadlines.length === 0 ? <p>No deadlines available for your role.</p> : <>
      <label>Deadline<select value={selected} disabled={Boolean(busy)} onChange={(event) => { setSelected(event.target.value); setFile(null); setError(''); setMessage('') }}>{deadlines.map((item) => <option value={item.id} key={item.id}>{item.title} — {new Date(item.due_at).toLocaleString()}</option>)}</select></label>
      {current && <><p><strong>{countdown(current.due_at, now)}</strong></p><p>{current.branch_id ? branches.find((item) => item.id === current.branch_id)?.name || 'Branch' : 'Entire church'}</p></>}
      {reportsLoading && <p>Loading reports…</p>}
      {current?.can_submit && !reportsLoading && !reportsFailed && !mine?.submitted_at && <form className="my-form" onSubmit={upload}><label>{mine ? `Resume upload: ${mine.file_name}` : 'Report file'}<input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" onChange={(event) => setFile(event.target.files?.[0] || null)} required /></label><button className="button button-dark" disabled={Boolean(busy)}><ActionLabel busy={busy === 'upload'} pending="Uploading…">Upload and submit</ActionLabel></button></form>}
      {mine && !mine.submitted_at && <div className="my-item-actions"><p>Upload incomplete. Retry the upload, finish it if the file arrived, or discard it.</p><button className="button button-outline" disabled={Boolean(busy)} onClick={() => finishPending(mine)}>Finish pending upload</button><button className="button button-outline" disabled={Boolean(busy)} onClick={() => discard(mine)}>Discard pending upload</button></div>}
      <div className="my-list">{reports.filter((report) => report.submitted_at).map((report) => <article className="my-list-item" key={report.id}><div><strong>{report.file_name}</strong><p>{report.is_mine ? 'Your report' : report.submitter_email} · {new Date(report.submitted_at).toLocaleString()}</p></div><button className="text-button" disabled={Boolean(busy)} onClick={() => download(report)}>Download</button></article>)}</div>
    </>}
  </section>
  {managerAssignments.length > 0 && <section className="directory-card my-card"><h2>Set a report deadline</h2><p>Select the church or a branch covered by your deadline-management role. Leaders with report-submission permission in that scope will see it.</p>
    <form className="my-form" onSubmit={createDeadline}><label>Report title<input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} /></label>
      <label>Scope<select required value={branch} onChange={(event) => setBranch(event.target.value)}><option value="">Select scope</option>{canCreateFor(null) && <option value="all">Entire church</option>}{branches.filter((item) => canCreateFor(item.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Deadline (your local time)<input type="datetime-local" value={due} onChange={(event) => setDue(event.target.value)} required /></label>
      <button className="button button-dark" disabled={Boolean(busy)}><ActionLabel busy={busy === 'deadline'} pending="Saving…">Create deadline</ActionLabel></button></form>
  </section>}</div>
}
