export const personalNavigation = [
  { id: 'profile', label: 'My profile' },
  { id: 'announcements', label: 'Announcements' },
  { id: 'calendar', label: 'My calendar' },
  { id: 'my-attendance', label: 'My attendance' },
  { id: 'community', label: 'Community' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'personal-settings', label: 'Settings' },
]

export const managementNavigation = [
  { id: 'members', label: 'Members', permission: 'members.view' },
  { id: 'membership-requests', label: 'Membership requests', permission: 'members.update' },
  { id: 'children', label: 'Children', permission: 'children.view' },
  { id: 'families', label: 'Families', permission: 'members.view' },
  { id: 'visitors', label: 'Visitors', permission: 'visitors.view' },
  { id: 'branches', label: 'Branches', permission: 'org.branches.view' },
  { id: 'users', label: 'Users & access', permission: 'org.users.view' },
  { id: 'roles', label: 'Roles & permissions', permission: 'roles.manage' },
  { id: 'ministries', label: 'Ministries', permission: 'ministries.view' },
  { id: 'departments', label: 'Departments', permission: 'departments.view' },
  { id: 'attendance', label: 'Attendance', permission: 'attendance.view' },
  { id: 'absences', label: 'Reported absences', permission: 'attendance.absences.view' },
  { id: 'events', label: 'Events', permission: 'events.view' },
  { id: 'reports', label: 'Reports', permission: 'reports.view' },
  { id: 'leadership-reports', label: 'Leadership reports', permissions: ['leadership.deadlines.manage', 'leadership.reports.submit'] },
  { id: 'org-settings', label: 'Organization settings', permission: 'org.settings.manage' },
  { id: 'billing', label: 'Billing', permission: 'org.settings.manage' },
  { id: 'audit', label: 'Audit trail', orgAdminOnly: true },
]

export function isOrganizationAdmin(owner, assignments) {
  return owner || assignments.some((assignment) => !assignment.branch_id && assignment.roles?.is_org_admin)
}

export function visibleManagementNavigation(owner, assignments) {
  const admin = isOrganizationAdmin(owner, assignments)
  return managementNavigation.filter((item) => admin || (!item.orgAdminOnly && assignments.some((assignment) =>
    assignment.roles?.permissions?.includes(item.permission)
      || item.permissions?.some((permission) => assignment.roles?.permissions?.includes(permission))
      || (item.id === 'children' && assignment.roles?.permissions?.includes('members.view')))))
}

export function mobileNavigationGroups(owner, assignments, extraItems = []) {
  const visible = [...visibleManagementNavigation(owner, assignments), ...extraItems]
  const groups = [
    { id: 'members', label: 'Members', ids: ['members', 'membership-requests', 'families', 'children', 'ministries', 'departments', 'bereavement'] },
    { id: 'users', label: 'Users', ids: ['users', 'roles'] },
    { id: 'admin', label: 'Admin', ids: ['visitors', 'branches', 'attendance', 'absences', 'events', 'reports', 'leadership-reports', 'org-settings', 'billing', 'audit'] },
  ]
  const result = groups.map(({ ids, ...group }) => ({
    ...group,
    items: ids.map((id) => visible.find((item) => item.id === id)).filter(Boolean),
  })).filter((group) => group.items.length)
  return [
    { id: 'home', label: 'Home', items: [{ id: 'dashboard', label: 'Overview' }] },
    ...result,
    { id: 'more', label: 'More', items: [
      ...(owner ? [
        { id: 'organizations', label: 'Manage organizations' },
        { id: 'applications', label: 'Church applications' },
        { id: 'plans', label: 'Plans & billing' },
      ] : []),
      ...personalNavigation,
      ...visible.filter((item) => item.id === 'sermons'),
    ] },
  ]
}
