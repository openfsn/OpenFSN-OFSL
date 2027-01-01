// TypeScript SDK 资源与字符串辅助代码生成（已清除退役的 v1 C++ 支持代码）。
import { buildTypescriptStringSupportCode } from './emit-context-sdk-preamble.mjs';

export function buildTypescriptResourceSupportCode(context) {
  return (context.resourceModels ?? []).map((resource) => `export class ${resource.name} {
  private destroyed = false;

  private constructor(
    private rawHandle: unknown,
    private readonly owner: ${context.sdkSurface},
    private readonly ownerToken: OfslOwnerToken,
  ) {}

  static createFromOwner(
    factory: symbol,
    rawHandle: unknown,
    owner: ${context.sdkSurface},
    ownerToken: OfslOwnerToken,
  ): ${resource.name} {
    if (factory !== OFSL_RESOURCE_FACTORY) {
      throw new OFSLError('${context.moduleName}', -4, 'OFSN_ERR_NOT_INITIALIZED', 'resource factory is not initialized');
    }
    return new ${resource.name}(rawHandle, owner, ownerToken);
  }

  get nativeHandle(): unknown {
    if (this.destroyed || this.rawHandle === null || !this.ownerToken.live) {
      throw new OFSLError('${context.moduleName}', -4, 'OFSN_ERR_NOT_INITIALIZED', 'resource is not initialized');
    }
    return this.rawHandle;
  }

  assertOwner(ownerToken: OfslOwnerToken): void {
    if (this.destroyed || this.rawHandle === null || !this.ownerToken.live || this.ownerToken !== ownerToken) {
      throw new OFSLError('${context.moduleName}', -4, 'OFSN_ERR_NOT_INITIALIZED', 'resource is not initialized');
    }
  }

  isDestroyedFor(ownerToken: OfslOwnerToken): boolean {
    return this.destroyed && this.ownerToken === ownerToken;
  }

  isClosedFor(ownerToken: OfslOwnerToken): boolean {
    return this.isDestroyedFor(ownerToken);
  }

  markDestroyed(): void {
    this.destroyed = true;
    this.rawHandle = null;
  }

  async close(): Promise<void> {
    if (this.destroyed) return;
    if (!this.ownerToken.live) {
      this.markDestroyed();
      return;
    }
    await this.owner.${resource.lifecycle?.destroy ?? 'destroy'}(this);
  }
}`).join('\n\n');
}

export function buildTypescriptSdkSupportModel(context) {
  const resourceSupport = buildTypescriptResourceSupportCode(context);
  const hasResources = resourceSupport.length > 0;
  const usesDirectString = idlUsesDirectStringInput(context.idl);
  const usesCanonicalJson = idlUsesCanonicalJson(context.idl);
  return {
    tsStringSupportCode: usesDirectString
      ? buildTypescriptStringSupportCode(context.moduleName)
      : usesCanonicalJson ? 'const OFSL_TEXT_ENCODER = new TextEncoder();\n' : '',
    tsOwnerTokenSupportCode: hasResources ? `const OFSL_RESOURCE_FACTORY = Symbol('ofsl.resource.factory');\ntype OfslOwnerToken = { live: boolean };\n${resourceSupport}` : '',
    tsOwnerTokenFieldCode: hasResources ? '  private readonly ownerToken: OfslOwnerToken = { live: true };' : '',
    tsOwnerDeadCondition: hasResources ? ' || !this.ownerToken.live' : '',
    tsOwnerTerminateCode: hasResources ? '    this.ownerToken.live = false;\n' : '',
  };
}

function idlUsesDirectStringInput(idl = {}) {
  return Object.values(idl.services ?? {}).some((service) =>
    Object.values(service?.functions ?? {}).some((fn) =>
      (fn?.params ?? []).some((param) => param?.direction !== 'out'
        && (param?.type?.type === 'string' || param?.type === 'string'))));
}

function idlUsesCanonicalJson(idl = {}) {
  const types = idl.types ?? {};
  const usesComposite = (typeRef, unwrapOptional = false) => {
    if (!typeRef || typeof typeRef !== 'object') return false;
    if (unwrapOptional && typeRef.type === 'optional') return usesComposite(typeRef.item);
    if (['array', 'map', 'optional'].includes(typeRef.type)) return true;
    return types[typeRef.type]?.kind === 'struct';
  };
  return Object.values(idl.services ?? {}).some((service) =>
    Object.values(service?.functions ?? {}).some((fn) =>
      (fn?.params ?? []).some((param) => usesComposite(param?.type))
      || usesComposite(fn?.returns, true)));
}

export function applyManagedDestroyGuard(body, resourceName, target) {
  if (!resourceName) return body;
  if (target === 'php') {
    return body.replace(
      `        $${resourceName}->assertOwner($this->ownerToken);`,
      `        if ($${resourceName}->isDestroyedFor($this->ownerToken)) {\n            return;\n        }\n        $${resourceName}->assertOwner($this->ownerToken);`,
    );
  }
  return body.replace(
    '        self._ensure_open()\n',
    `        if (${resourceName}.is_destroyed_for(self._owner_token)):\n            return\n        self._ensure_open()\n`,
  );
}

export function buildCppHeaderSupportCode() {
  return '';
}

export function buildCppSourceSupportCode() {
  return '';
}

export function buildCppResourceSupportCode() {
  return '';
}

export function buildCppOwnerLifecycleSupportCode() {
  return '';
}
