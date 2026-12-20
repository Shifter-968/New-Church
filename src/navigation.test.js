import test from 'node:test'
import assert from 'node:assert/strict'
import { isOrganizationAdmin, visibleManagementNavigation, managementNavigation, mobileNavigationGroups, personalNavigation } from './navigation.js'

test('organization administrator sees all management navigation', () => {
  const assignments = [{ branch_id: null, roles: { is_org_admin: true, permissions: [] } }]
  assert.equal(visibleManagementNavigation(false, assignments).length, managementNavigation.length)
})

test('branch administrator and member see only granted management modules', () => {
  const assignments = [{ branch_id: 'a', roles: { is_org_admin: true, permissions: ['members.view'] } }]
  assert.equal(isOrganizationAdmin(false, assignments), false)
  const ids = visibleManagementNavigation(false, assignments).map((item) => item.id)
  assert.ok(ids.includes('members'))
  assert.ok(!ids.includes('users'))
  assert.ok(!ids.includes('audit'))
  assert.deepEqual(visibleManagementNavigation(false, []), [])
})

test('absence notices require their own permission in navigation', () => {
  const assignments = [{ branch_id: 'a', roles: { is_org_admin: false, permissions: ['attendance.absences.view'] } }]
  const ids = visibleManagementNavigation(false, assignments).map((item) => item.id)
  assert.ok(ids.includes('absences'))
  assert.ok(!ids.includes('attendance'))
  assert.ok(!visibleManagementNavigation(false, [{ branch_id: 'a', roles: { permissions: ['attendance.view'] } }]).some((item) => item.id === 'absences'))
})

test('children tab is available to child-specific roles without exposing member or family tabs', () => {
  const assignments = [{ branch_id: 'a', roles: { permissions: ['children.view'] } }]
  const ids = visibleManagementNavigation(false, assignments).map((item) => item.id)
  assert.ok(ids.includes('children'))
  assert.ok(!ids.includes('members'))
  assert.ok(!ids.includes('families'))
})

test('either report permission exposes leadership reports without exposing unrelated areas', () => {
  for (const permission of ['leadership.reports.submit', 'leadership.deadlines.manage']) {
    const assignments = [{ branch_id: 'a', roles: { permissions: [permission] } }]
    assert.deepEqual(visibleManagementNavigation(false, assignments).map((item) => item.id), ['leadership-reports'])
    assert.ok(mobileNavigationGroups(false, assignments).find((group) => group.id === 'admin').items.some((item) => item.id === 'leadership-reports'))
  }
})

test('conditionally available bereavement page appears in the members group', () => {
  const groups = mobileNavigationGroups(false, [], [{ id: 'bereavement', label: 'Bereavement policy' }])
  assert.deepEqual(groups.find((group) => group.id === 'members').items.map((item) => item.id), ['bereavement'])
  assert.ok(!mobileNavigationGroups(false, []).some((group) => group.id === 'members'))
})

test('enabled sermons appear once in the mobile more menu', () => {
  const extra = [{ id: 'sermons', label: 'Sermons' }]
  const groups = mobileNavigationGroups(false, [], extra)
  assert.equal(groups.flatMap((group) => group.items).filter((item) => item.id === 'sermons').length, 1)
  assert.ok(groups.find((group) => group.id === 'more').items.some((item) => item.id === 'sermons'))
  assert.ok(!mobileNavigationGroups(false, []).flatMap((group) => group.items).some((item) => item.id === 'sermons'))
})

test('mobile groups contain every permitted page and no ungranted management pages', () => {
  for (const [owner, assignments] of [
    [true, []],
    [false, [{ branch_id: null, roles: { is_org_admin: true, permissions: [] } }]],
    [false, [{ branch_id: 'a', roles: { permissions: ['children.view', 'attendance.view'] } }]],
    [false, []],
  ]) {
    const groups = mobileNavigationGroups(owner, assignments)
    const items = groups.flatMap((group) => group.items.map((item) => item.id))
    const expected = ['dashboard', ...personalNavigation.map((item) => item.id), ...visibleManagementNavigation(owner, assignments).map((item) => item.id), ...(owner ? ['organizations', 'applications', 'plans'] : [])]
    assert.deepEqual([...items].sort(), expected.sort())
    assert.equal(new Set(items).size, items.length)
    assert.ok(groups.every((group) => group.items.length))
  }
})
