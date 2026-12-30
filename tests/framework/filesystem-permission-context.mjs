// filesystem matrix 专用权限展开：在不改 ofsn_context_t ABI 的前提下，把 grant 映射为可精确匹配的 scope token。
// @aiep ofsl-filesystem-uri-grant-provider-closure-plan#feature/grant-evaluator
// @aiep ofsl-filesystem-uri-grant-provider-closure-plan#feature/matrix-expanded
export function resolveFilesystemPermissionPayload(context) {
  if (typeof context?.rawJson === 'string') {
    return context.rawJson;
  }
  if (!Array.isArray(context?.permissions)) {
    throw new Error('permission vector context must provide permissions or rawJson');
  }
  const permissions = [...context.permissions];
  for (const grant of context.grants ?? []) {
    if (!grant || typeof grant !== 'object') continue;
    const scheme = String(grant.scheme ?? '');
    const root = String(grant.root ?? '').replace(/\/$/, '');
    const mode = String(grant.mode ?? '');
    if (!scheme || !root || !['read', 'write', 'read-write'].includes(mode)) continue;
    const actions = mode === 'read-write' ? ['read', 'write'] : [mode];
    const hasExpiry = typeof grant.expiresAt === 'string' && grant.expiresAt.length > 0;
    const expiresAtMs = hasExpiry ? Date.parse(grant.expiresAt) : null;
    for (const action of actions) {
      permissions.push([
        `filesystem.grant.${scheme}.${action}:${root}`,
        `revoked=${grant.revoked === true ? '1' : '0'}`,
        `expiresAtMs=${Number.isFinite(expiresAtMs) ? String(expiresAtMs) : hasExpiry ? 'invalid' : 'none'}`,
      ].join(';'));
    }
  }
  return JSON.stringify([...new Set(permissions)]);
}
