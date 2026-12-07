import test from 'node:test'
import assert from 'node:assert/strict'
import { checkSignInAccess } from './signInAccess.js'

function clientWith(results) {
  const calls = []
  return {
    calls,
    async rpc(name, args) {
      calls.push({ name, args })
      assert.ok(results.length, `Unexpected RPC: ${name}`)
      return results.shift()
    },
  }
}

test('rejects an unregistered account for the selected church', async () => {
  const client = clientWith([{ data: false, error: null }])
  assert.equal(await checkSignInAccess(client, { user_metadata: {} }, 'church-a'), false)
  assert.deepEqual(client.calls, [{ name: 'workspace_sign_in_allowed', args: { target_org: 'church-a' } }])
})

test('allows an existing registration without completing it again', async () => {
  const client = clientWith([{ data: true }])
  assert.equal(await checkSignInAccess(client, { user_metadata: { individual_registration: {} } }, null), true)
  assert.deepEqual(client.calls, [{ name: 'workspace_sign_in_allowed', args: { target_org: null } }])
})

test('completes a new individual registration before checking access again', async () => {
  const client = clientWith([{ data: false }, { data: 'pending' }, { data: true }])
  assert.equal(await checkSignInAccess(client, { user_metadata: { individual_registration: {} } }, 'church-a'), true)
  assert.deepEqual(client.calls.map((call) => call.name), ['workspace_sign_in_allowed', 'complete_individual_registration', 'workspace_sign_in_allowed'])
})

test('does not allow completion for another church or conceal lookup failures', async () => {
  const user = { user_metadata: { individual_registration: {} } }
  const client = clientWith([{ data: false }, { data: 'completed' }, { data: false }])
  assert.equal(await checkSignInAccess(client, user, 'church-b'), false)
  await assert.rejects(checkSignInAccess(clientWith([{ error: new Error('database unavailable') }]), user, null), /database unavailable/)
  await assert.rejects(checkSignInAccess(clientWith([{ data: false }, { error: new Error('registration failed') }]), user, null), /registration failed/)
  await assert.rejects(checkSignInAccess(clientWith([{ data: null }]), user, null), /Unable to verify church access/)
})
