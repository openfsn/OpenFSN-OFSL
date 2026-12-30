// Gateway 是受控部署基础设施，不形成第二套公开 Network SDK。
export { createNetworkGateway } from './gateway.js';
export type {
  GatewayAuditEvent,
  GatewayAuditSink,
  GatewayDependencies,
  GatewayHealthSnapshot,
  GatewayInfo,
  GatewaySecretProvider,
  NetworkGatewayInstance,
} from './gateway.js';
export { validateGatewayDestination } from './policy.js';
export type {
  DestinationPolicyInput,
  GatewayConfigInput,
  GatewayDataEndpointInput,
  GatewayDestinationRulesInput,
  GatewayDnsPolicy,
  GatewayEndpoint,
  GatewayListenerAllowlistRuleInput,
  GatewayQuotaInput,
  NormalizedDestinationRules,
  NormalizedGatewayConfig,
  NormalizedListenerAllowlistRule,
  NormalizedQuota,
  ValidatedDestination,
  ValidatedListenRequest,
} from './policy.js';
