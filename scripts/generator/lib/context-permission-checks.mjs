// C ABI 与 operation 共用 route 和权限投影，condition 不作为可授动作查询。
export function buildContextPermissionChecks(requires = [], options = {}) {
  if ((!Array.isArray(requires) || requires.length === 0) && options.requiresAuth !== true) return '';
  const attributes = options.attributes ?? {};
  const denied = attributes.permissionDenied === 'false' ? '{ *out_value = 0; return OFSN_OK; }' : 'return OFSN_ERR_PERMISSION_DENIED;';
  const status = (value) => attributes.permissionDenied === 'false'
    ? `if (${value} == OFSN_ERR_PERMISSION_DENIED) ${denied}\n    if (${value} != OFSN_OK) return ${value};`
    : `if (${value} != OFSN_OK) return ${value};`;
  const route = options.skipRoute ? [] : [
    ...(attributes.authorizationRoute === 'managed_r1' ? [] : [`  if (context == nullptr) ${denied}`]),
    '  {',
    `    const auto route_status = ofsn_context_check_authorization_route_v1(context, ${attributes.authorizationRoute === 'managed_r1' ? 'OFSN_AUTHORIZATION_ROUTE_MANAGED_R1' : 'OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL'});`,
    `    ${status('route_status')}`,
    '  }',
  ];
  if (options.routeOnly) return route.join('\n');
  return [...route, ...requires.flatMap((scope) => {
    const condition = attributes.authorizationRoute === 'managed_r1'
      && options.definitions?.find((definition) => definition.id === scope)?.kind === 'verification_condition';
    return [
      '  {', '    int32_t allowed = 0;',
      `    const ofsn_status_t permission_status = ${condition ? 'ofsn_context_verify_condition_v1' : 'ofsn_context_has_permission'}(context, ${JSON.stringify(String(scope))}, ${Buffer.byteLength(String(scope), 'utf8')}, &allowed);`,
      `    ${status('permission_status')}`,
      `    if (!allowed) ${denied}`, '  }',
    ];
  })].join('\n');
}
