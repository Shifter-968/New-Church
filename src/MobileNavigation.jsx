import React, { useEffect, useState } from 'react'
import { Building2, Ellipsis, LayoutDashboard, ShieldCheck, Users, X } from 'lucide-react'
import { mobileNavigationGroups } from './navigation'
import './mobile-navigation.css'

const icons = { home: LayoutDashboard, members: Users, users: ShieldCheck, admin: Building2, more: Ellipsis }

export default function MobileNavigation({ owner, assignments, page, navigate, extraItems = [] }) {
  const [open, setOpen] = useState(null)
  const groups = mobileNavigationGroups(owner, assignments, extraItems)
  const selectedGroup = groups.find((group) => group.items.some((item) => item.id === page))
  const openGroup = groups.find((group) => group.id === open)

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event) => { if (event.key === 'Escape') setOpen(null) }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  function choose(id) {
    setOpen(null)
    navigate(id)
  }

  return <div className="mobile-navigation">
    {openGroup && <>
      <button className="mobile-navigation-backdrop" aria-label="Close navigation" onClick={() => setOpen(null)} />
      <section className="mobile-navigation-sheet" aria-label={`${openGroup.label} navigation`}>
        <div className="mobile-navigation-sheet-heading"><strong>{openGroup.label}</strong><button aria-label="Close navigation" onClick={() => setOpen(null)}><X size={19} /></button></div>
        <div className="mobile-navigation-links">{openGroup.items.map((item) => <button key={item.id} className={page === item.id ? 'selected' : ''} aria-current={page === item.id ? 'page' : undefined} onClick={() => choose(item.id)}>{item.label}</button>)}</div>
      </section>
    </>}
    <nav className="mobile-navigation-bar" aria-label="Mobile navigation">
      {groups.map((group) => {
        const Icon = icons[group.id]
        const selected = selectedGroup?.id === group.id
        return <button key={group.id} className={selected ? 'selected' : ''} aria-expanded={group.id === 'home' ? undefined : open === group.id} onClick={() => group.id === 'home' ? choose('dashboard') : setOpen(open === group.id ? null : group.id)}><span><Icon size={20} /></span><small>{group.label}</small></button>
      })}
    </nav>
  </div>
}
