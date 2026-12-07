export async function checkSignInAccess(client, user, requestedOrg) {
  async function allowed() {
    const { data, error } = await client.rpc('workspace_sign_in_allowed', { target_org: requestedOrg || null })
    if (error) throw error
    if (typeof data !== 'boolean') throw new Error('Unable to verify church access.')
    return data
  }

  if (await allowed()) return true
  if (!user.user_metadata?.individual_registration) return false

  const { error } = await client.rpc('complete_individual_registration')
  if (error) throw error
  return allowed()
}
