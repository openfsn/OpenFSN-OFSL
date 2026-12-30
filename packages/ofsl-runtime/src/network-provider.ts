// Network runtime Provider 决策与宿主桥接契约（不实现 Core 语义）。

export type NetworkProviderModeName =
  | 'auto'
  | 'native'
  | 'browser'
  | 'host_bridge'
  | 'direct'
  | 'webtransport_gateway'
  | 'websocket_gateway';

export type NetworkUnitId =
  | 'network_capability'
  | 'network_dns'
  | 'network_tcp'
  | 'network_udp'
  | 'network_http'
  | 'network_websocket'
  | 'network_server';

export type NetworkPlatform = 'native' | 'standard_web' | 'browser' | 'node' | 'cpp';

export interface NetworkProviderAttempt {
  readonly mode: Exclude<NetworkProviderModeName, 'auto'>;
  readonly status: 'selected' | 'unsupported' | 'permission_denied';
  readonly available: boolean;
  readonly authorized: boolean;
}

export interface NetworkProviderIdentity {
  readonly mode: Exclude<NetworkProviderModeName, 'auto'>;
  readonly name: string;
  readonly version?: string;
  readonly capabilities: readonly string[];
  readonly limitations: readonly string[];
  readonly transportSemantics: 'native' | 'remote_stream' | 'remote_datagram' | 'reliable_tunnel';
}

export interface NetworkServerRouteDiagnostic {
  readonly requestedPlacement: 1 | 2 | 3 | null;
  readonly actualPlacement: 1 | 2 | 3 | null;
  readonly provider: {
    readonly mode: 1 | 2 | 3 | 4 | 5 | 6 | 7;
    readonly name: string;
    readonly version: string | null;
    readonly capabilities: readonly string[];
    readonly limitations: readonly string[];
    readonly transportSemantics: 1 | 2 | 3 | 4 | null;
  } | null;
  readonly endpoint: {
    readonly address: { readonly family: 1 | 2; readonly value: string; readonly scopeId: number | null };
    readonly port: number;
  } | null;
}

export interface NetworkProviderErrorInfo {
  readonly module: 'network';
  readonly code: -5 | -9;
  readonly name: 'OFSN_ERR_NOT_SUPPORTED' | 'OFSN_ERR_PERMISSION_DENIED';
  readonly retryable: false;
  readonly detail: string;
}

export interface NetworkProviderDecision {
  readonly requested: NetworkProviderModeName;
  readonly resolved: Exclude<NetworkProviderModeName, 'auto'> | null;
  readonly identity: NetworkProviderIdentity | null;
  readonly authorizedOperations: readonly string[];
  readonly attempts: readonly NetworkProviderAttempt[];
  readonly error: NetworkProviderErrorInfo | null;
}

export interface NetworkProviderAuthorization {
  readonly permissions?: readonly string[];
  readonly scopes?: readonly string[];
  readonly allowedModes?: readonly Exclude<NetworkProviderModeName, 'auto'>[];
  readonly modes?: readonly Exclude<NetworkProviderModeName, 'auto'>[];
}

export type NetworkProviderAvailability = Partial<
  Record<Exclude<NetworkProviderModeName, 'auto'>, boolean | Partial<Record<NetworkUnitId, boolean>>>
>;

export interface NetworkProviderResolverOptions {
  readonly availability?: NetworkProviderAvailability;
}

export interface NetworkPlatformInput {
  readonly kind?: NetworkPlatform;
  readonly platform?: NetworkPlatform;
  readonly runtime?: NetworkPlatform;
  readonly placement?: 'local' | 'auto' | 'gateway';
}

export interface NetworkCapabilitySnapshot {
  readonly unit: NetworkUnitId;
  readonly provider: NetworkProviderIdentity;
  readonly operations: readonly string[];
  readonly limitations: readonly string[];
}

const MODES: readonly NetworkProviderModeName[] = [
  'auto',
  'native',
  'browser',
  'host_bridge',
  'direct',
  'webtransport_gateway',
  'websocket_gateway',
];

const UNITS: readonly NetworkUnitId[] = [
  'network_capability',
  'network_dns',
  'network_tcp',
  'network_udp',
  'network_http',
  'network_websocket',
  'network_server',
];

type ResolvedMode = Exclude<NetworkProviderModeName, 'auto'>;

const RESOLVED_MODES: readonly ResolvedMode[] = MODES.filter((mode): mode is ResolvedMode => mode !== 'auto');
const MODE_SET = new Set<string>(MODES);
const UNIT_SET = new Set<string>(UNITS);
const RESOLVED_MODE_SET = new Set<string>(RESOLVED_MODES);

const MODE_METADATA: Record<ResolvedMode, Omit<NetworkProviderIdentity, 'mode' | 'version'>> = Object.freeze({
  native: Object.freeze({
    name: 'ofsl-native',
    capabilities: Object.freeze(['network.capability.read']),
    limitations: Object.freeze([]),
    transportSemantics: 'native' as const,
  }),
  browser: Object.freeze({
    name: 'standard-web-browser',
    capabilities: Object.freeze(['network.capability.read']),
    limitations: Object.freeze(['browser-hosted']),
    transportSemantics: 'remote_stream' as const,
  }),
  host_bridge: Object.freeze({
    name: 'ofsl-host-bridge',
    capabilities: Object.freeze(['network.capability.read']),
    limitations: Object.freeze(['host-bridge-authorized']),
    transportSemantics: 'remote_stream' as const,
  }),
  direct: Object.freeze({
    name: 'ofsl-direct-network',
    capabilities: Object.freeze(['network.capability.read']),
    limitations: Object.freeze(['direct-network-authorized']),
    transportSemantics: 'native' as const,
  }),
  webtransport_gateway: Object.freeze({
    name: 'ofsl-webtransport-gateway',
    capabilities: Object.freeze(['network.capability.read']),
    limitations: Object.freeze(['gateway-authorized']),
    transportSemantics: 'remote_stream' as const,
  }),
  websocket_gateway: Object.freeze({
    name: 'ofsl-websocket-gateway',
    capabilities: Object.freeze(['network.capability.read']),
    limitations: Object.freeze(['gateway-authorized', 'reliable-tunnel']),
    transportSemantics: 'reliable_tunnel' as const,
  }),
});

const UNIT_OPERATIONS: Record<NetworkUnitId, readonly string[]> = Object.freeze({
  network_capability: Object.freeze(['info']),
  network_dns: Object.freeze(['resolve']),
  network_tcp: Object.freeze(['connect', 'read', 'write', 'info']),
  network_udp: Object.freeze(['bind', 'read', 'write', 'info']),
  network_http: Object.freeze(['execute', 'open', 'write', 'read', 'info', 'cancel']),
  network_websocket: Object.freeze(['connect', 'read', 'write', 'close', 'info']),
  network_server: Object.freeze(['listen', 'accept', 'read', 'write', 'close', 'info']),
});

const UNIT_OPERATION_PERMISSIONS: Record<NetworkUnitId, Record<string, string>> = Object.freeze({
  network_capability: Object.freeze({ info: 'network.capability.read' }),
  network_dns: Object.freeze({ resolve: 'network.dns.resolve' }),
  network_tcp: Object.freeze({ connect: 'network.tcp.connect', read: 'network.tcp.read', write: 'network.tcp.write', info: 'network.tcp.read' }),
  network_udp: Object.freeze({ bind: 'network.udp.bind', read: 'network.udp.read', write: 'network.udp.write', info: 'network.udp.read' }),
  network_http: Object.freeze({ execute: 'network.http.execute', open: 'network.http.open', write: 'network.http.write', read: 'network.http.read', info: 'network.http.read', cancel: 'network.http.cancel' }),
  network_websocket: Object.freeze({ connect: 'network.websocket.connect', read: 'network.websocket.read', write: 'network.websocket.write', close: 'network.websocket.close', info: 'network.websocket.read' }),
  network_server: Object.freeze({ listen: 'network.server.listen', accept: 'network.server.accept', read: 'network.server.read', write: 'network.server.write', close: 'network.server.close', info: 'network.server.read' }),
});

const UNIT_PERMISSIONS: Record<NetworkUnitId, readonly string[]> = Object.freeze(
  Object.fromEntries(
    (Object.entries(UNIT_OPERATION_PERMISSIONS) as Array<[NetworkUnitId, Record<string, string>]>).map(([unit, operationPermissions]) => [
      unit,
      Object.freeze([...new Set(Object.values(operationPermissions))]),
    ]),
  ) as Record<NetworkUnitId, readonly string[]>,
);

export const NETWORK_PROVIDER_MODES: readonly NetworkProviderModeName[] = Object.freeze([...MODES]);
export const NETWORK_PROVIDER_UNITS: readonly NetworkUnitId[] = Object.freeze([...UNITS]);
export const NetworkProviderMode: Readonly<Record<string, NetworkProviderModeName>> = Object.freeze(
  Object.fromEntries(MODES.map((mode) => [
    mode === 'host_bridge'
      ? 'HostBridge'
      : mode === 'webtransport_gateway'
        ? 'WebTransportGateway'
        : mode === 'websocket_gateway'
          ? 'WebSocketGateway'
          : mode[0].toUpperCase() + mode.slice(1),
    mode,
  ])),
);

export class NetworkProviderError extends Error {
  readonly module = 'network' as const;
  readonly code: number;
  readonly retryable: boolean;
  declare readonly route?: NetworkServerRouteDiagnostic;

  constructor(code: number, name: string, message: string, route?: NetworkServerRouteDiagnostic) {
    super(message);
    this.name = name;
    this.code = code;
    this.retryable = code === -7 || code === -8;
    if (route !== undefined) {
      Object.defineProperty(this, 'route', {
        value: createNetworkServerRouteDiagnostic(route),
        enumerable: true,
        writable: false,
        configurable: false,
      });
    }
  }
}

export function createNetworkServerRouteDiagnostic(route: NetworkServerRouteDiagnostic): NetworkServerRouteDiagnostic {
  const placement = (value: unknown): 1 | 2 | 3 | null => (value === 1 || value === 2 || value === 3 ? value : null);
  const rawProvider = route?.provider;
  const provider = rawProvider && Number.isInteger(rawProvider.mode) && rawProvider.mode >= 1 && rawProvider.mode <= 7
    ? rawProvider
    : null;
  const rawEndpoint = route?.endpoint;
  const endpoint = rawEndpoint?.address && (rawEndpoint.address.family === 1 || rawEndpoint.address.family === 2)
    && typeof rawEndpoint.address.value === 'string' && Number.isInteger(rawEndpoint.port)
    ? rawEndpoint
    : null;
  return freezeCopy({
    requestedPlacement: placement(route?.requestedPlacement),
    actualPlacement: placement(route?.actualPlacement),
    provider: provider == null ? null : {
      mode: provider.mode,
      name: provider.name,
      version: provider.version ?? null,
      capabilities: provider.capabilities,
      limitations: provider.limitations,
      transportSemantics: provider.transportSemantics ?? null,
    },
    endpoint: endpoint == null ? null : {
      address: { family: endpoint.address.family, value: endpoint.address.value, scopeId: endpoint.address.scopeId ?? null },
      port: endpoint.port,
    },
  });
}

function freezeCopy<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return Object.freeze(value.map(freezeCopy)) as unknown as T;
  }
  return Object.freeze(
    Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, freezeCopy(entry)])),
  ) as T;
}

export class NetworkProviderResolver {
  readonly availability: NetworkProviderAvailability;

  constructor(options: NetworkProviderResolverOptions = {}) {
    this.availability = normalizeAvailability(options.availability);
  }

  resolve(
    unit: NetworkUnitId,
    platform: NetworkPlatform | NetworkPlatformInput,
    requested: NetworkProviderModeName = 'auto',
    authorization?: NetworkProviderAuthorization,
  ): NetworkProviderDecision {
    const normalizedUnit = normalizeUnit(unit);
    const normalizedPlatform = normalizePlatform(platform);
    const normalizedRequested = normalizeMode(requested);
    const candidates = candidateModes(normalizedUnit, normalizedPlatform, normalizedRequested, platform);
    const attempts: NetworkProviderAttempt[] = [];

    for (const mode of candidates) {
      const authorized = isAuthorized(authorization, normalizedUnit, mode);
      if (!authorized) {
        attempts.push({ mode, status: 'permission_denied', available: false, authorized: false });
        return decision(normalizedUnit, normalizedRequested, null, attempts, permissionError(), authorization);
      }

      const available = this.isAvailable(mode, normalizedUnit, normalizedPlatform);
      if (!available) {
        attempts.push({ mode, status: 'unsupported', available: false, authorized: true });
        continue;
      }

      attempts.push({ mode, status: 'selected', available: true, authorized: true });
      return decision(normalizedUnit, normalizedRequested, mode, attempts, null, authorization);
    }

    return decision(normalizedUnit, normalizedRequested, null, attempts, unsupportedError(), authorization);
  }

  isAvailable(
    mode: ResolvedMode,
    unit: NetworkUnitId,
    platform: NetworkPlatform,
    _platformInput?: NetworkPlatform | NetworkPlatformInput,
  ): boolean {
    if (mode === 'webtransport_gateway' || mode === 'websocket_gateway') return false;
    const configured = this.availability[mode];
    if (typeof configured === 'boolean') return configured;
    if (configured && typeof configured === 'object' && Object.hasOwn(configured, unit)) {
      return configured[unit] === true;
    }
    if (configured && typeof configured === 'object' && Object.hasOwn(configured, platform)) {
      return (configured as Record<string, unknown>)[platform] === true;
    }
    if (configured !== undefined) return Boolean(configured);
    if (mode === 'native') return platform === 'native';
    if (mode === 'browser') return platform === 'standard_web';
    return false;
  }
}

export class NetworkUnitProvider {
  #disposed = false;
  readonly unit: NetworkUnitId;
  private readonly _identity: NetworkProviderIdentity;
  private readonly _authorizedOperations: readonly string[];

  constructor(unit: NetworkUnitId, identity: NetworkProviderIdentity, authorizedOperations: readonly string[] = []) {
    this.unit = normalizeUnit(unit);
    this._identity = normalizeIdentity(identity);
    this._authorizedOperations = Object.freeze(
      UNIT_OPERATIONS[this.unit].filter((operation) => authorizedOperations.includes(operation)),
    );
  }

  identity(): NetworkProviderIdentity {
    this.assertActive();
    return clone(this._identity);
  }

  capabilities(): NetworkCapabilitySnapshot {
    this.assertActive();
    return {
      unit: this.unit,
      provider: this.identity(),
      operations: [...this._authorizedOperations],
      limitations: [...this._identity.limitations],
    };
  }

  dispose(): void {
    this.#disposed = true;
  }

  private assertActive(): void {
    if (this.#disposed) throw notInitializedError();
  }
}

export class NetworkProviderFactory {
  create(unit: NetworkUnitId, _context: unknown, providerDecision: NetworkProviderDecision): NetworkUnitProvider {
    const normalizedUnit = normalizeUnit(unit);
    if (!providerDecision || typeof providerDecision !== 'object') {
      throw invalidArgError('Provider 决策不能为空');
    }
    if (providerDecision.error || !providerDecision.resolved || !RESOLVED_MODE_SET.has(providerDecision.resolved)) {
      const error = providerDecision.error;
      if (error?.code === -9) throw new NetworkProviderError(-9, 'OFSN_ERR_PERMISSION_DENIED', 'Provider 授权被拒绝');
      throw new NetworkProviderError(-5, 'OFSN_ERR_NOT_SUPPORTED', '请求的 Provider 不可用');
    }
    if (providerDecision.identity?.mode !== providerDecision.resolved) {
      throw invalidArgError('Provider 决策的 identity 与 resolved 不一致');
    }
    return new NetworkUnitProvider(normalizedUnit, providerDecision.identity, providerDecision.authorizedOperations ?? []);
  }
}

export function createNetworkProviderResolver(options: NetworkProviderResolverOptions = {}): NetworkProviderResolver {
  return new NetworkProviderResolver(options);
}

export function createNetworkProviderFactory(): NetworkProviderFactory {
  return new NetworkProviderFactory();
}

function decision(
  unit: NetworkUnitId,
  requested: NetworkProviderModeName,
  resolved: ResolvedMode | null,
  attempts: NetworkProviderAttempt[],
  error: NetworkProviderErrorInfo | null,
  authorization?: NetworkProviderAuthorization,
): NetworkProviderDecision {
  return Object.freeze({
    requested,
    resolved,
    identity: resolved ? normalizeIdentity({ mode: resolved }) : null,
    authorizedOperations: resolved ? Object.freeze(resolveAuthorizedOperations(unit, authorization)) : Object.freeze([]),
    attempts: attempts.map((attempt) => Object.freeze({ ...attempt })),
    error,
  });
}

function resolveAuthorizedOperations(unit: NetworkUnitId, authorization?: NetworkProviderAuthorization): string[] {
  const permissions = authorization?.permissions ?? authorization?.scopes;
  if (!Array.isArray(permissions)) return [];
  if (permissions.includes('*')) return [...UNIT_OPERATIONS[unit]];
  return UNIT_OPERATIONS[unit].filter((operation) => permissions.includes(UNIT_OPERATION_PERMISSIONS[unit][operation]));
}

function normalizeAvailability(value: unknown): NetworkProviderAvailability {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidArgError('Provider availability 必须是对象');
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!RESOLVED_MODE_SET.has(key)) throw invalidArgError('未知的 Provider mode');
    const entry = obj[key];
    if (typeof entry !== 'boolean' && (!entry || typeof entry !== 'object' || Array.isArray(entry))) {
      throw invalidArgError('Provider availability 项必须是布尔值或 unit 映射');
    }
  }
  return { ...(obj as NetworkProviderAvailability) };
}

function normalizeUnit(value: unknown): NetworkUnitId {
  if (typeof value !== 'string' || !UNIT_SET.has(value)) throw invalidArgError('未知的 network unit');
  return value as NetworkUnitId;
}

function normalizeMode(value: unknown): NetworkProviderModeName {
  const mode = typeof value === 'string' ? value : (value as { mode?: unknown } | null)?.mode;
  if (typeof mode !== 'string' || !MODE_SET.has(mode)) throw invalidArgError('未知的 Provider mode');
  return mode as NetworkProviderModeName;
}

function normalizePlatform(value: unknown): 'native' | 'standard_web' {
  const obj = value as NetworkPlatformInput | null;
  const platform = typeof value === 'string' ? value : obj?.kind ?? obj?.platform ?? obj?.runtime;
  if (platform === 'native' || platform === 'node' || platform === 'cpp') return 'native';
  if (platform === 'standard_web' || platform === ('standard-web' as string) || platform === 'web' || platform === 'browser') return 'standard_web';
  throw invalidArgError('未知的 network platform');
}

function candidateModes(
  unit: NetworkUnitId,
  platform: 'native' | 'standard_web',
  requested: NetworkProviderModeName,
  platformInput: unknown,
): ResolvedMode[] {
  if (requested !== 'auto') return [requested];
  const placement = typeof platformInput === 'object' && platformInput !== null
    ? (platformInput as NetworkPlatformInput).placement
    : undefined;
  if (platform === 'native' && unit === 'network_server' && placement === 'gateway') {
    return ['webtransport_gateway', 'websocket_gateway'];
  }
  if (platform === 'native') return ['native'];
  if (unit === 'network_server' && placement === 'local') return [];
  if (unit === 'network_http' || unit === 'network_websocket') {
    return ['browser', 'host_bridge', 'direct', 'webtransport_gateway', 'websocket_gateway'];
  }
  return ['host_bridge', 'direct', 'webtransport_gateway', 'websocket_gateway'];
}

function isAuthorized(authorization: NetworkProviderAuthorization | undefined, unit: NetworkUnitId, mode: ResolvedMode): boolean {
  if (!authorization || typeof authorization !== 'object') return false;
  const allowedModes = authorization.allowedModes ?? authorization.modes;
  if (allowedModes !== undefined && (!Array.isArray(allowedModes) || !allowedModes.includes(mode))) return false;
  const permissions = authorization.permissions ?? authorization.scopes;
  if (!Array.isArray(permissions)) return false;
  if (permissions.includes('*')) return true;
  return permissions.some((permission) => UNIT_PERMISSIONS[unit]?.includes(permission));
}

function normalizeIdentity(input: Partial<NetworkProviderIdentity> & { mode: ResolvedMode }): NetworkProviderIdentity {
  const mode = normalizeResolvedMode(input?.mode);
  const metadata = MODE_METADATA[mode];
  const capabilities = sortedUnique(input?.capabilities ?? metadata.capabilities);
  const limitations = sortedUnique(input?.limitations ?? metadata.limitations);
  const identity: {
    mode: ResolvedMode;
    name: string;
    version?: string;
    capabilities: string[];
    limitations: string[];
    transportSemantics: NetworkProviderIdentity['transportSemantics'];
  } = {
    mode,
    name: sanitizeText(input?.name ?? metadata.name, metadata.name),
    capabilities,
    limitations,
    transportSemantics: input?.transportSemantics ?? metadata.transportSemantics,
  };
  if (input?.version !== undefined) identity.version = sanitizeText(input.version, 'unknown');
  return identity;
}

function normalizeResolvedMode(value: unknown): ResolvedMode {
  if (typeof value !== 'string' || !RESOLVED_MODE_SET.has(value)) throw invalidArgError('Provider identity 必须使用已解析的 mode');
  return value as ResolvedMode;
}

function sortedUnique(values: readonly string[]): string[] {
  if (!Array.isArray(values)) throw invalidArgError('Provider identity 数组不能为空');
  return [...new Set(values.map((value) => sanitizeText(value, 'redacted')))].sort(compareCodePoint);
}

function sanitizeText(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  if (/(?:https?:|token|secret|password|authorization|cookie|[?&](?:key|token)=|(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?|[\\/]|@)/i.test(value)) return fallback;
  const sanitized = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 128);
  return sanitized || fallback;
}

function compareCodePoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function clone(value: NetworkProviderIdentity): NetworkProviderIdentity {
  return {
    ...value,
    capabilities: [...value.capabilities],
    limitations: [...value.limitations],
  };
}

function providerError(code: -5 | -9, name: 'OFSN_ERR_NOT_SUPPORTED' | 'OFSN_ERR_PERMISSION_DENIED', detail: string): NetworkProviderErrorInfo {
  return Object.freeze({ code, name, retryable: false as const, detail, module: 'network' as const });
}

function invalidArgError(detail: string): NetworkProviderError {
  return new NetworkProviderError(-2, 'OFSN_ERR_INVALID_ARG', detail);
}

function notInitializedError(): NetworkProviderError {
  return new NetworkProviderError(-4, 'OFSN_ERR_NOT_INITIALIZED', 'Provider 已释放');
}

function unsupportedError(): NetworkProviderErrorInfo {
  return providerError(-5, 'OFSN_ERR_NOT_SUPPORTED', '请求的 Provider 不可用');
}

function permissionError(): NetworkProviderErrorInfo {
  return providerError(-9, 'OFSN_ERR_PERMISSION_DENIED', 'Provider 授权被拒绝');
}
