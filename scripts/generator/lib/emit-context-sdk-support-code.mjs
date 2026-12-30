import { buildTypescriptStringSupportCode } from './emit-context-sdk-preamble.mjs';

function structModels(context = {}) {
  return Object.values(context.namedTypeModels ?? {})
    .filter((model) => model?.kind === 'struct');
}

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

function sortStructModelsForCpp(context = {}) {
  const models = structModels(context);
  const byName = new Map(models.map((model) => [model.name, model]));
  const ordered = [];
  const visiting = new Set();
  const visited = new Set();

  function visit(model) {
    if (visited.has(model.name) || visiting.has(model.name)) return;
    visiting.add(model.name);
    for (const field of model.fields ?? []) {
      for (const dependency of cppStructDependencies(field.publicTypes?.cpp_sdk, byName)) {
        visit(dependency);
      }
    }
    visiting.delete(model.name);
    visited.add(model.name);
    ordered.push(model);
  }

  for (const model of models) {
    visit(model);
  }
  return ordered;
}

function cppStructDependencies(typeName = '', byName) {
  const dependencies = [];
  for (const [name, model] of byName.entries()) {
    if (typeName === name || typeName.includes(`<${name}>`) || typeName.includes(`<${name},`)) {
      dependencies.push(model);
    }
  }
  return dependencies;
}


export function buildCppHeaderSupportCode(context) {
  const structs = context.deliveryProfile === 'test_fixture' ? sortStructModelsForCpp(context) : [];
  const resources = context.resourceModels ?? [];
  const ownerStateName = `${context.sdkSurface}OwnerState`;
  const resourceDeclarations = resources.map((resource) => `class ${resource.name} {
public:
  ${resource.name}() noexcept = default;
  ~${resource.name}() noexcept;
  ${resource.name}(${resource.name}&& other) noexcept;
  ${resource.name}& operator=(${resource.name}&& other) noexcept;
  ${resource.name}(const ${resource.name}&) = delete;
  ${resource.name}& operator=(const ${resource.name}&) = delete;
  ${resource.cType}* nativeHandle() const noexcept { return state_ != nullptr && state_->live ? handle_ : nullptr; }
  bool isLiveFor(const std::shared_ptr<${ownerStateName}>& owner_state) const noexcept { return handle_ != nullptr && state_ != nullptr && state_->live && state_ == owner_state; }
  bool isDestroyedFor(const std::shared_ptr<${ownerStateName}>& owner_state) const noexcept { return handle_ == nullptr && state_ != nullptr && state_ == owner_state; }
${resource.destroyCName ? '  ofsn_status_t destroy() noexcept;' : ''}
private:
  friend class ${context.sdkSurface};
  ${resource.name}(${resource.cType}* handle, ${resource.contextType}* owner, std::shared_ptr<${ownerStateName}> state) noexcept : handle_(handle), owner_(owner), state_(state) {}
  void markDestroyed() noexcept { handle_ = nullptr; }
  ${resource.cType}* handle_ = nullptr;
  ${resource.contextType}* owner_ = nullptr;
  std::shared_ptr<${ownerStateName}> state_;
};`).join('\n\n');
  const structDeclarations = structs.map((model) => `struct ${model.name} {
${model.fields.map((field) => `  ${field.publicTypes?.cpp_sdk ?? 'void'} ${field.name};`).join('\n')}
};`).join('\n\n');
  const ownerStateDeclaration = `struct ${ownerStateName} {
  bool live = true;
};

inline std::shared_ptr<${ownerStateName}> ofsl_make_standalone_${ownerStateName}() noexcept {
  try {
    auto state = std::make_shared<${ownerStateName}>();
    return state;
  } catch (...) {
    return nullptr;
  }
}

`;
  return `${structDeclarations}${structDeclarations ? '\n\n' : ''}${ownerStateDeclaration}${resourceDeclarations}\n\n`;
}

export function buildCppSourceSupportCode(context) {
  const structs = sortStructModelsForCpp(context);
  if (structs.length === 0) {
    return '';
  }
  const structEncoders = structs.map((model) => `std::string encodeJson(const ${model.name}&) {
  return "{}";
}

${model.name} decode${model.name}(const std::string&) {
  return ${model.name}{};
}`).join('\n\n');
  const structReaders = structs.map((model) => `template <>
struct JsonReader<${model.name}> {
  static ${model.name} read(const std::string& raw) { return decode${model.name}(raw); }
};`).join('\n\n');
  return `std::string encodeJson(const std::string& value) {
  return value;
}

template <typename T>
std::string encodeJson(const T&) {
  return "{}";
}

${structEncoders}

${structReaders}

`;
}

export function buildCppResourceSupportCode(context) {
  return (context.resourceModels ?? []).map((resource) => {
    const cleanup = resource.destroyCName
      ? `ofsn_status_t ${resource.name}::destroy() noexcept {
  if (handle_ == nullptr) return OFSN_OK;
  if (owner_ == nullptr || state_ == nullptr || !state_->live) {
    // owner token 已失效时严禁再下穿 C ABI，Core 已由 owner context 统一回收。
    handle_ = nullptr;
    owner_ = nullptr;
    state_.reset();
    return OFSN_OK;
  }
  const auto status = ${resource.destroyCName}(handle_);
  if (status == OFSN_OK) {
    handle_ = nullptr;
    owner_ = nullptr;
  }
  return status;
}`
      : '';
    const destructor = resource.destroyCName
      ? `${resource.name}::~${resource.name}() noexcept { (void)destroy(); }`
      : `${resource.name}::~${resource.name}() noexcept { handle_ = nullptr; owner_ = nullptr; state_.reset(); }`;
    const moveAssignmentCleanup = resource.destroyCName
      ? `    const auto destroy_status = destroy();
    if (destroy_status != OFSN_OK) return *this;`
      : `    handle_ = nullptr;
    owner_ = nullptr;
    state_.reset();`;
    return `${cleanup}${cleanup ? '\n\n' : ''}${destructor}

${resource.name}::${resource.name}(${resource.name}&& other) noexcept
    : handle_(std::exchange(other.handle_, nullptr)), owner_(std::exchange(other.owner_, nullptr)), state_(std::exchange(other.state_, nullptr)) {}

${resource.name}& ${resource.name}::operator=(${resource.name}&& other) noexcept {
  if (this != &other) {
${moveAssignmentCleanup}
    handle_ = std::exchange(other.handle_, nullptr);
    owner_ = std::exchange(other.owner_, nullptr);
    state_ = std::exchange(other.state_, nullptr);
  }
  return *this;
}`;
  }).join('\n\n');
}

export function buildCppOwnerLifecycleSupportCode(context) {
  return '';
}
