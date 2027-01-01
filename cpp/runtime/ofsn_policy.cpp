// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#include "ofsn_policy.h"
#include "ofsn_authority_state.hpp"
#include "ofsn_policy_host.hpp"
#include "ofsn_policy_catalog.hpp"
#include "ofsn_linux_d05_activation_internal.hpp"
#include "ofsn_random.h"
#include "ofsn_utf8.h"
#include <algorithm>
#include <array>
#include <cctype>
#include <cstring>
#include <filesystem>
#include <limits>
#include <utility>
#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif
#include "ofsn_internal_sha256.hpp"
namespace ofsl::runtime::policy {
namespace {
template<class Action> ofsn_status_t boundary(Action&& action) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  AuditDrain auditDrain;
  try { return action(); }
  catch (const Failure& failure) { return failure.status; }
  catch (...) { return statusFromException(std::current_exception()); }
}
ofsn_status_t output(std::string_view value, uint8_t* out, uint64_t capacity, uint64_t* length) noexcept {
  if (!length) return OFSN_ERR_NULL_PTR;
  if (capacity < value.size()) { *length = value.size(); return OFSN_ERR_BUFFER_TOO_SMALL; }
  if (!out) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}
void copy(std::string_view value, uint8_t* out, uint64_t* length) noexcept {
  std::memcpy(out,value.data(),value.size()); *length = value.size();
}
std::string browserDatabaseFilename(std::string_view targetId, std::string_view resourceDomain,
    std::string_view rootId, std::string_view uri) {
#if defined(OFSN_COMPILED_POLICY_CATALOG_INCLUDE) || defined(OFSN_POLICY_CATALOG_SEPARATE)
  InternalSha256 hash;
  const auto updateField = [&hash](std::string_view field) {
    if (field.size() > (std::numeric_limits<std::uint32_t>::max)()) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
    const auto length = static_cast<std::uint32_t>(field.size());
    const std::array<uint8_t,4> prefix{
      static_cast<uint8_t>(length >> 24), static_cast<uint8_t>(length >> 16),
      static_cast<uint8_t>(length >> 8), static_cast<uint8_t>(length)};
    hash.update(prefix.data(),prefix.size());
    hash.update(reinterpret_cast<const uint8_t*>(field.data()),field.size());
  };
  updateField(targetId); updateField(resourceDomain); updateField(rootId); updateField(uri);
  char digestHex[65]{};
  hash.finalHex(digestHex);
  std::string filename = "/ofsl-db-v1-";
  filename.reserve(filename.size() + 64 + sizeof(".sqlite3") - 1);
  filename.append(digestHex, 64);
  filename += ".sqlite3";
  return filename;
#else
  (void)targetId; (void)resourceDomain; (void)rootId; (void)uri;
  fail(OFSN_ERR_NOT_SUPPORTED);
#endif
}
std::shared_ptr<AuthorityState> managedAuthority(const uint8_t* token) {
  auto authority = findAuthority(token);
  if (!authority || !authority->alive || !authority->managed) fail(OFSN_ERR_PERMISSION_DENIED);
  return authority;
}
std::string resultJSON(const ManagedState& state, const Json& publication, uint64_t previous, uint64_t invalidated) {
  return "{\"schemaVersion\":\"1\",\"targetId\":" + quote(state.targetId)
      + ",\"runtimeDomainId\":" + quote(state.runtimeDomainId) + ",\"policyEpoch\":" + quote(state.policyEpoch)
      + ",\"managerEpoch\":" + quote(state.managerEpoch) + ",\"candidateId\":" + quote(publication.at("candidateId").string())
      + ",\"operationId\":" + quote(publication.at("operationId").string())
      + ",\"operationSequence\":" + quote(publication.at("operationSequence").string())
      + ",\"previousRevision\":" + quote(std::to_string(previous)) + ",\"appliedRevision\":" + quote(std::to_string(previous + 1))
      + ",\"invalidatedGrantCount\":" + quote(std::to_string(invalidated)) + ",\"state\":\"applied\"}\n";
}
bool invalidated(const GrantState& grant, const Snapshot& next, const ManagedState& state, uint64_t wall, uint64_t* steps) {
  const auto owner = grant.owner.lock();
  if (!owner || !owner->principal || !grant.sources || grant.sources->actions.size() != grant.scopes.size()) return true;
  for (const auto& source : grant.sources->actions) {
    const auto* b = binding(next,source.bindingId); const auto* g = group(next,source.groupId);
    if (!b || !g || b->revision != source.bindingRevision || g->revision != source.groupRevision) return true;
  }
  const FileSelector request{owner->domain,grant.sources->rootId,grant.uri,grant.scopeKind == OFSN_GRANT_SCOPE_SUBTREE};
  for (const auto& b : next.bindings) {
    if (++*steps > state.limits.evaluationSteps) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
    if (!b.deny || (b.validUntilMs && b.validUntilMs <= wall) || !matches(b.principal,*owner->principal)
        || !intersects(b.resource,request)) continue;
    const auto* g = group(next,b.groupId);
    for (const auto& action : grant.scopes) {
      const auto definition = state.definitions.find(action);
      if (definition != state.definitions.end() && definition->second.unit == "database"
          && (b.resource.subtree || b.resource.uri != grant.uri)) continue;
      if (std::find(g->actions.begin(),g->actions.end(),action) != g->actions.end()) return true;
    }
  }
  return false;
}
struct PrepareLease final {
  std::shared_ptr<ManagedState> managed;
  ~PrepareLease() { if (managed) { std::lock_guard lock(authorityRegistry().mutex); managed->prepareActive = false; } }
};
void loadCatalog(ManagedState& state) {
  // 只读构建期物理owner的正式目录；复算兼容身份后才派生受管动作索引。
#if defined(OFSN_COMPILED_POLICY_CATALOG_INCLUDE) || defined(OFSN_POLICY_CATALOG_SEPARATE)
  const std::string_view bytes = compiledPolicyCatalog();
  if (bytes.empty()) fail(OFSN_ERR_NOT_SUPPORTED);
  auto value = parse(reinterpret_cast<const uint8_t*>(bytes.data()),bytes.size(),1048576,32,
      state.limits.policyWorkingBytes,true);
  value.shape({"schema","schemaVersion","contractUnits","definitions","operations","compatibilityId"});
  if (value.at("schema").string() != "ofsl.permission-catalog@1" || value.at("schemaVersion").string() != "1") fail();
  state.compatibilityId = value.at("compatibilityId").string();
  if (state.compatibilityId.size() != 64 || std::any_of(state.compatibilityId.begin(),state.compatibilityId.end(),[](char c) {
    return !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'));
  })) fail();
  value.object.erase(std::remove_if(value.object.begin(),value.object.end(),[](const auto& entry) {
    return entry.first == "compatibilityId";
  }),value.object.end());
  const auto canonicalBytes = canonical(value) + '\n';
  InternalSha256 hash;
  hash.update(reinterpret_cast<const uint8_t*>(canonicalBytes.data()),canonicalBytes.size());
  char actual[65]{};
  hash.finalHex(actual);
  if (std::memcmp(actual,state.compatibilityId.data(),64) != 0) fail();
  const auto& units = value.at("contractUnits");
  if (units.kind != Json::Kind::Array || units.array.empty()) fail();
  const auto& definitions = value.at("definitions"); if (definitions.kind != Json::Kind::Array) fail();
  for (const auto& definition : definitions.array) {
    definition.shape({"id","unit","kind"},{"proofKind"});
    const auto& id = definition.at("id").string(); const auto& unit = definition.at("unit").string();
    if (!validIdentityText(id.data(),id.size()) || id.size() > 64
        || std::none_of(units.array.begin(),units.array.end(),[&](const auto& item) { return item.string() == unit; })) fail();
    const auto& kind = definition.at("kind").string();
    if (kind != "assignable_action" && kind != "verification_condition") fail();
    Definition item{unit,"",kind == "verification_condition"};
    if (item.verification) {
      item.proofKind = definition.at("proofKind").string();
      if (item.proofKind != "runtime.filesystem.grant_current.v1") fail(OFSN_ERR_NOT_SUPPORTED);
    } else if (definition.find("proofKind")) fail();
    if (!state.definitions.emplace(id,std::move(item)).second) fail();
  }
  const auto& operations = value.at("operations"); if (operations.kind != Json::Kind::Array) fail();
  for (const auto& operation : operations.array) {
    const auto& route = operation.at("authorizationRoute").string();
    if (route == "legacy_literal") continue;
    const auto& unit = operation.at("unit").string();
    const auto isFsUnit = [](const char* candidate) noexcept {
      return std::strcmp(candidate, "filesystem_io") == 0
          || std::strcmp(candidate, "filesystem_meta") == 0
          || std::strcmp(candidate, "filesystem_watch") == 0
          || std::strcmp(candidate, "filesystem_lock") == 0
          || std::strcmp(candidate, "filesystem_acl") == 0;
    };
    const auto isPlatUnit = [](const char* candidate) noexcept {
      return std::strcmp(candidate, "platform") == 0
          || std::strcmp(candidate, "secret_store") == 0
          || std::strcmp(candidate, "app_shell") == 0;
    };
    if (route != "managed_r1" || (!isFsUnit(unit.c_str()) && unit != "database" && !isPlatUnit(unit.c_str()))) fail(OFSN_ERR_NOT_SUPPORTED);
    const auto mark = [&](const Json& actions) {
      if (actions.kind != Json::Kind::Array) fail();
      for (const auto& action : actions.array) {
        const auto found = state.definitions.find(action.string());
        const bool sameUnit = found != state.definitions.end() && (found->second.unit == unit || (isFsUnit(found->second.unit.c_str()) && isFsUnit(unit.c_str())));
        if (!sameUnit) fail();
        if (!found->second.verification) found->second.managedAction = true;
      }
    };
    const auto& requiresValue = operation.at("requires"); mark(requiresValue.at("all"));
    if (const auto* selected = requiresValue.find("select")) {
      const auto& cases = selected->at("cases"); if (cases.kind != Json::Kind::Array) fail();
      for (const auto& entry : cases.array) mark(entry.at("all"));
    }
    if (unit == "filesystem_io" && operation.at("cSymbol").string() == "ofsn_file_atomic_write") {
      if (const auto priv = state.definitions.find("filesystem.private_acl");
          priv != state.definitions.end() && !priv->second.verification
          && isFsUnit(priv->second.unit.c_str())) {
        priv->second.managedAction = true;
      }
    }
  }
  state.workingBytes = bytes.size() * 8;
#else
  (void)state;
  fail(OFSN_ERR_NOT_SUPPORTED);
#endif
}
std::string randomUUID() {
  uint8_t bytes[16]; const auto status = ofsn_random_fill(bytes,sizeof(bytes)); if (status != OFSN_OK) fail(status);
  bytes[6] = static_cast<uint8_t>((bytes[6] & 15) | 64); bytes[8] = static_cast<uint8_t>((bytes[8] & 63) | 128);
  static constexpr char hex[] = "0123456789abcdef";
  std::string value; value.reserve(36);
  for (size_t i = 0; i < sizeof(bytes); ++i) {
    if (i == 4 || i == 6 || i == 8 || i == 10) value += '-';
    value += hex[bytes[i] >> 4]; value += hex[bytes[i] & 15];
  }
  return value;
}
}
ActivationLease::ActivationLease(ActivationLease&& other) noexcept : bytes(std::exchange(other.bytes, 0)) {}
ActivationLease& ActivationLease::operator=(ActivationLease&& other) noexcept {
  if (this != &other) { release(); bytes = std::exchange(other.bytes, 0); }
  return *this;
}
void ActivationLease::release() noexcept {
  if (!bytes) return;
  auto& registry = authorityRegistry();
  std::lock_guard lock(registry.mutex);
  registry.policyPreparationBytes -= bytes;
  --registry.preparingAuthorities;
  bytes = 0;
}
ActivationLease::~ActivationLease() { release(); }

ofsn_status_t reserveAuthorityActivation(ActivationLease& activation) {
  auto& registry = authorityRegistry(); std::lock_guard lock(registry.mutex);
  uint64_t cap = Limits{}.managedBytesPerRuntime;
  uint64_t occupied = registry.policyPreparationBytes;
  for (const auto& entry : registry.tokens) if (entry.second.kind == TokenKind::Authority && entry.second.authority->managed) {
    cap = (std::min)(cap,entry.second.authority->managed->limits.managedBytesPerRuntime);
    occupied += retainedBytes(*entry.second.authority);
  }
  const auto reserved = Limits{}.policyWorkingBytes;
  if (registry.preparingAuthorities >= Limits{}.authoritiesPerRuntime || occupied > cap || reserved > cap - occupied)
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  registry.policyPreparationBytes += reserved; ++registry.preparingAuthorities; activation.bytes = reserved;
  return OFSN_OK;
}

ofsn_status_t registerAuthority(const std::shared_ptr<AuthorityState>& authority,
    ActivationLease& activation, uint8_t* tokenOutput) {
  auto& registry = authorityRegistry(); std::lock_guard lock(registry.mutex);
  if (activation.bytes == 0 || registry.policyPreparationBytes < activation.bytes)
    return OFSN_ERR_INTERNAL;
  uint64_t count = 0, cap = authority->managed->limits.authoritiesPerRuntime;
  uint64_t occupied = registry.policyPreparationBytes - activation.bytes;
  uint64_t byteCap = authority->managed->limits.managedBytesPerRuntime;
  for (const auto& entry : registry.tokens) if (entry.second.kind == TokenKind::Authority) {
    ++count;
    if (entry.second.authority->managed) {
      cap = (std::min)(cap,entry.second.authority->managed->limits.authoritiesPerRuntime);
      byteCap = (std::min)(byteCap,entry.second.authority->managed->limits.managedBytesPerRuntime);
      occupied += retainedBytes(*entry.second.authority);
    }
  }
  const auto bytes = retainedBytes(*authority);
  if (count >= cap || policyRetainedBytes(*authority) > authority->managed->limits.policyWorkingBytes
      || occupied > byteCap || bytes > byteCap - occupied
      || registry.nextIdentity == (std::numeric_limits<uint64_t>::max)()) return OFSN_ERR_RESOURCE_EXHAUSTED;
  auto status = freshToken(&authority->token); if (status != OFSN_OK) return status;
  authority->instance = registry.nextIdentity;
  authority->managed->auditDomainAlias = authority->instance;
  if (tokenOutput) std::memcpy(tokenOutput,authority->token.data(),OFSN_AUTHORITY_TOKEN_BYTES);
  const auto inserted = registry.tokens.emplace(authority->token,ActiveToken{TokenKind::Authority,authority,{},{},{}}).second;
  if (!inserted) return OFSN_ERR_RESOURCE_EXHAUSTED;
  ++registry.nextIdentity;
  recordAudit(*authority->managed,"authority-created");
  return OFSN_OK;
}
#if defined(OFSN_LINUX_D05_PLATFORM_ENABLED)
void loadD05PolicyCatalog(ManagedState& state) { loadCatalog(state); }
ofsl::ofstd::TextStorage createD05RandomUuid() { return randomUUID(); }
#endif
}
using namespace ofsl::runtime;
using namespace ofsl::runtime::policy;
namespace ofsl::runtime::policy { ofsn_status_t validateHostEpochInit(const char*, const Json&) noexcept; ofsn_status_t prepareTrustedHostEpoch(const char*, const char*, const Json&, const Json&, PreparedHost*) noexcept; bool verifyHostOwnerIdentity(const void*, const Principal&) noexcept; }
ofsn_status_t ofsn_trusted_application_authority_create_v1(const uint8_t* config, uint64_t length,
    uint8_t* out, uint64_t capacity, uint64_t* outLength) {
  return boundary([&] {
    if (!config || !outLength) return OFSN_ERR_NULL_PTR;
    if (!length) return OFSN_ERR_INVALID_ARG;
    if (length > 1048576) return OFSN_ERR_RESOURCE_EXHAUSTED;
    ActivationLease activation;
    auto status = reserveAuthorityActivation(activation);
    if (status != OFSN_OK) return status;
    const auto value = parse(config,length,1048576,32,Limits{}.policyWorkingBytes);
    value.shape({"schemaVersion","targetId","limits","providerId","roots","initialization"},{"databaseMappings"});
    if (value.at("schemaVersion").string() != "1") fail();
    const auto& initialization = value.at("initialization");
    status = validateHostEpochInit(value.at("providerId").string().c_str(), initialization); if (status != OFSN_OK) return status;
    auto authority = std::make_shared<AuthorityState>(); authority->managed = std::make_shared<ManagedState>();
    auto& managed = *authority->managed; managed.limits = parseLimits(value.at("limits"));
    managed.targetId = value.at("targetId").string();
    if (!validIdentityText(managed.targetId.data(),managed.targetId.size()) || managed.targetId.size() > managed.limits.identityBytes) fail();
    const auto& roots = value.at("roots"); if (roots.kind != Json::Kind::Array || roots.array.empty() || roots.array.size() > 64) fail();
    for (const auto& root : roots.array) {
      const auto& uri = root.at("uriRoot").string(); const auto& domain = root.at("resourceDomain").string();
      if (uri.size() > managed.limits.uriBytes || !canonicalResourceURI(uri)
          || domain.size() > managed.limits.identityBytes || !validIdentityText(domain.data(),domain.size())) fail();
      if (static_cast<uint64_t>(std::count(uri.begin(),uri.end(),'/')) - 1 > managed.limits.selectorPathSegments)
        return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    loadCatalog(managed);
    status = outputTokenShape(out,capacity,outLength); if (status != OFSN_OK) return status;
    requireAudit(managed);
    const auto providerId = value.at("providerId").string();
    PreparedHost prepared;
    status = prepareTrustedHostEpoch(providerId.c_str(),managed.targetId.c_str(),initialization,roots,&prepared);
    if (status != OFSN_OK) return status;
    if (!prepared.trustedTime) return OFSN_ERR_NOT_SUPPORTED;
    if (const auto* mappings = value.find("databaseMappings")) {
      if (mappings->kind != Json::Kind::Array) fail();
      if (mappings->array.size() > 64) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
      if (!mappings->array.empty() && std::none_of(managed.definitions.begin(),managed.definitions.end(),[](const auto& entry) {
        return entry.second.unit == "database" && !entry.second.verification && entry.second.managedAction;
      })) fail(OFSN_ERR_NOT_SUPPORTED);
      for (const auto& item : mappings->array) {
        item.shape({"logicalDatabaseId","resourceDomain","rootId","uri","schemaVersion","catalog"},
            {"accessMode","backend","mariadb"});
        DatabaseMapping m{};
        m.logicalId = item.at("logicalDatabaseId").string();
        m.resourceDomain = item.at("resourceDomain").string();
        m.rootId = item.at("rootId").string();
        m.uri = item.at("uri").string();
        if (const auto* accessMode = item.find("accessMode")) {
          const auto& modeValue = accessMode->string();
          if (modeValue == "READ_WRITE") m.writable = true;
          else if (modeValue != "READ_ONLY") fail();
        }
        if (const auto* backendField = item.find("backend")) {
          const auto& backendName = backendField->string();
          if (backendName == "mariadb") m.backend = DatabaseBackendKind::MariaDb;
          else if (backendName != "sqlite") fail();
        }
        const auto schemaVersion = item.at("schemaVersion").number();
        if (schemaVersion == 0 || schemaVersion > (std::numeric_limits<std::uint32_t>::max)()) fail();
        m.schemaVersion = static_cast<std::uint32_t>(schemaVersion);
        m.catalog = parseDatabaseCatalog(item.at("catalog"),managed.limits,m.schemaVersion);
        m.catalogBytes = m.catalog->retainedBytes;
        if (m.logicalId.empty() || m.logicalId.size() > 64 || !is_valid_utf8(
            reinterpret_cast<const uint8_t*>(m.logicalId.data()),m.logicalId.size())
            || std::any_of(m.logicalId.begin(),m.logicalId.end(),[](unsigned char c){return c < 0x20 || c == 0x7f;})
            || m.resourceDomain.size() > managed.limits.identityBytes || m.uri.size() > managed.limits.uriBytes
            || !canonicalResourceURI(m.uri) || !ofsl::pal::filesystem::validUri(m.uri)) fail();
        if (static_cast<uint64_t>(std::count(m.uri.begin(),m.uri.end(),'/')) - 1 > managed.limits.selectorPathSegments)
          fail(OFSN_ERR_RESOURCE_EXHAUSTED);
        const auto root = std::find_if(prepared.rootConfigs.begin(),prepared.rootConfigs.end(),[&](const auto& r) {
          return r.rootId == m.rootId && r.resourceDomain == m.resourceDomain;
        });
        const bool browserVolatile = providerId == "browser-volatile-fs-v1" || providerId == "browser-opfs-fs-v1";
        if (root == prepared.rootConfigs.end() || (!browserVolatile && root->nativePath.empty()) || m.uri.size() <= root->uriRoot.size()
            || m.uri.compare(0,root->uriRoot.size(),root->uriRoot) != 0 || m.uri[root->uriRoot.size()] != '/') fail();
        if (std::any_of(managed.databaseMappings.begin(),managed.databaseMappings.end(),[&](const auto& other) {
          return other.logicalId == m.logicalId || other.uri == m.uri;
        })) fail();
if (m.backend == DatabaseBackendKind::MariaDb) {
  // MariaDB 仅允许可信 Native 服务端宿主装配；Web/WASM 物理拒绝。
#if defined(__EMSCRIPTEN__)
  fail(OFSN_ERR_NOT_SUPPORTED);
#endif
  if (browserVolatile) fail(OFSN_ERR_NOT_SUPPORTED);
  const auto* mn = item.find("mariadb");
  if (!mn) fail();
  mn->shape({"host","port","database","user","password"},{"charset","sslCa","sslCert","sslKey"});
  const auto okTxt = [](const std::string& t, size_t maxL, bool allowE) {
    if ((!allowE && t.empty()) || t.size() > maxL) return false;
    if (!is_valid_utf8(reinterpret_cast<const uint8_t*>(t.data()), t.size())) return false;
    return std::none_of(t.begin(), t.end(), [](unsigned char c) { return c < 0x20 || c == 0x7f; });
  };
  DatabaseMariaDbConfig cfg;
  cfg.host = mn->at("host").string();
  const auto pn = mn->at("port").number();
  if (pn == 0 || pn > 65535) fail();
  cfg.port = static_cast<uint16_t>(pn);
  cfg.database = mn->at("database").string();
  cfg.user = mn->at("user").string();
  cfg.password = mn->at("password").string();
  cfg.charset = "utf8mb4";
  if (const auto* n = mn->find("charset")) cfg.charset = n->string();
  if (const auto* n = mn->find("sslCa")) cfg.sslCa = n->string();
  if (const auto* n = mn->find("sslCert")) cfg.sslCert = n->string();
  if (const auto* n = mn->find("sslKey")) cfg.sslKey = n->string();
  if (!okTxt(cfg.host, 255, false)
      || std::any_of(cfg.host.begin(), cfg.host.end(), [](unsigned char c) {
        return std::isspace(c) || c == '\'' || c == '"' || c == '\\';
      })) fail();
  if (cfg.database.empty() || cfg.database.size() > 64) fail();
  for (size_t i = 0; i < cfg.database.size(); ++i) {
    const auto c = static_cast<unsigned char>(cfg.database[i]);
    if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_'
        || (i && ((c >= '0' && c <= '9') || c == '-')))) fail();
  }
  if (!okTxt(cfg.user, 128, false) || !okTxt(cfg.password, 256, true)) fail();
  if (cfg.charset.empty() || cfg.charset.size() > 32
      || std::any_of(cfg.charset.begin(), cfg.charset.end(), [](unsigned char c) {
        return !((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_');
      })) fail();
  if (!okTxt(cfg.sslCa, 4096, true) || !okTxt(cfg.sslCert, 4096, true)
      || !okTxt(cfg.sslKey, 4096, true)) fail();
  m.mariadb = std::move(cfg);
  managed.databaseMappings.push_back(std::move(m));
  continue;
}
        if (item.find("mariadb")) fail();
        if (browserVolatile) {
          m.nativePath = browserDatabaseFilename(managed.targetId,m.resourceDomain,m.rootId,m.uri);
          if (std::any_of(managed.databaseMappings.begin(),managed.databaseMappings.end(),[&](const auto& other) {
            return other.backend == DatabaseBackendKind::Sqlite && other.nativePath == m.nativePath;
          })) fail();
          managed.databaseMappings.push_back(std::move(m));
          continue;
        }
        const auto base = std::filesystem::path{std::u8string(root->nativePath.begin(),root->nativePath.end())};
        const auto relativeText = m.uri.substr(root->uriRoot.size()+1);
        size_t segmentStart = 0;
        while (segmentStart < relativeText.size()) {
          const auto end = relativeText.find('/',segmentStart);
          auto segment = relativeText.substr(segmentStart,end == std::string::npos ? end : end-segmentStart);
          const auto dot = segment.find('.'); if (dot != std::string::npos) segment.resize(dot);
          std::transform(segment.begin(),segment.end(),segment.begin(),[](unsigned char c) { return static_cast<char>(std::toupper(c)); });
          if (segment == "CON" || segment == "PRN" || segment == "AUX" || segment == "NUL"
              || (segment.size() == 4 && (segment.starts_with("COM") || segment.starts_with("LPT"))
                  && segment[3] >= '1' && segment[3] <= '9')) fail();
          if (end == std::string::npos) break;
          segmentStart = end+1;
        }
        const auto relative = std::filesystem::path{std::u8string(relativeText.begin(),relativeText.end())};
        if (!base.is_absolute() || relative.empty() || relative.is_absolute()) fail();
        const auto path = (base / relative).lexically_normal();
        for (const auto& other : managed.databaseMappings) {
          if (other.backend != DatabaseBackendKind::Sqlite) continue;
          const auto existing = std::filesystem::path{std::u8string(other.nativePath.begin(),other.nativePath.end())};
#if defined(_WIN32)
          const int comparison = CompareStringOrdinal(path.c_str(),-1,existing.c_str(),-1,TRUE);
          if (!comparison || comparison == CSTR_EQUAL) fail();
#else
          if (path == existing) fail();
#endif
        }
        std::error_code ec;
        auto current = base;
        for (const auto& part : relative) {
          current /= part;
          const auto stat = std::filesystem::symlink_status(current,ec);
          if (ec && ec != std::errc::no_such_file_or_directory) fail();
          if (!ec && std::filesystem::is_symlink(stat)) fail();
          if (current != path && (ec || !std::filesystem::is_directory(stat))) fail();
          if (current == path && !ec && !std::filesystem::is_regular_file(stat)) fail();
          ec.clear();
        }
        const auto encoded = path.u8string();
        m.nativePath.assign(reinterpret_cast<const char*>(encoded.data()),encoded.size());
        managed.databaseMappings.push_back(std::move(m));
      }
    }
    managed.trustedTime = true; managed.roots = std::move(prepared.roots);
    authority->fileProvider = std::move(prepared.provider);
    authority->hostLifecycle = std::move(prepared.lifecycle);
    managed.policyEpoch = randomUUID(); managed.managerEpoch = randomUUID(); managed.runtimeDomainId = randomUUID();
    auto initial = std::make_shared<Snapshot>(); initial->targetId = managed.targetId;
    initial->policyEpoch = managed.policyEpoch; initial->compatibilityId = managed.compatibilityId; initial->revision = 1;
    managed.snapshot = std::move(initial);
    status = registerAuthority(authority,activation,nullptr); if (status != OFSN_OK) return status;
    publishToken(authority->token,out,outLength); return OFSN_OK;
  });
}
ofsn_status_t ofsn_host_authority_bind_managed_v1(const uint8_t* bootstrap, uint64_t length,
    uint8_t*, uint64_t, uint64_t* outLength) {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  if (!bootstrap || !outLength) return OFSN_ERR_NULL_PTR;
  if (!length) return OFSN_ERR_INVALID_ARG;
  return OFSN_ERR_NOT_SUPPORTED;
}
ofsn_status_t ofsn_resource_owner_create_managed_v1(const uint8_t* token, uint64_t tokenLength,
    const uint8_t* json, uint64_t jsonLength, uint8_t* out, uint64_t capacity, uint64_t* length) {
  return boundary([&] {
    auto status = tokenShape(token,tokenLength); if (status != OFSN_OK) return status;
    if (!json || !length) return OFSN_ERR_NULL_PTR;
    std::shared_ptr<AuthorityState> authority; std::shared_ptr<void> hostLifecycle;
    MemoryLease memory;
    {
      std::lock_guard lock(authorityRegistry().mutex); authority = managedAuthority(token);
      if (authority->closing) return OFSN_ERR_BUSY;
      if (jsonLength > authority->managed->limits.policyJsonBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
      memory.bytes = jsonLength * 128 + 8192;
      if (!reserveBytes(*authority,memory.bytes)) { memory.bytes = 0; return OFSN_ERR_RESOURCE_EXHAUSTED; }
      memory.authority = authority; hostLifecycle = authority->hostLifecycle;
    }
    const auto managed = authority->managed;
    const auto value = parse(json,jsonLength,managed->limits.policyJsonBytes,managed->limits.jsonDepth,managed->limits.policyWorkingBytes);
    value.shape({"schemaVersion","principal","resourceDomain","maximumContexts"});
    if (value.at("schemaVersion").string() != "1") fail();
    auto principal = std::make_shared<const Principal>(parsePrincipal(value.at("principal"),managed->limits));
    const auto domain = value.at("resourceDomain").string();
    if (!validIdentityText(domain.data(),domain.size()) || domain.size() > managed->limits.identityBytes) fail();
    const auto maximum = value.at("maximumContexts").number();
    if (!maximum || maximum > managed->limits.contextsPerOwner) fail();
    auto owner = std::make_shared<OwnerState>(); owner->subject = principal->subjectId; owner->domain = domain;
    if (!verifyHostOwnerIdentity(hostLifecycle.get(),*principal)) return OFSN_ERR_PERMISSION_DENIED;
    owner->maximumContexts = maximum; owner->principal = std::move(principal); owner->authority = authority;
    std::lock_guard lock(authorityRegistry().mutex);
    if (!authority->alive || authority->closing) return OFSN_ERR_PERMISSION_DENIED;
    uint64_t wall = 0, elapsed = 0;
    if (!trustedNow(*managed,&wall,&elapsed) || wall < owner->principal->authenticatedAtMs || wall >= owner->principal->validUntilMs)
      return OFSN_ERR_PERMISSION_DENIED;
    if (managed->mutationSequence == (std::numeric_limits<uint64_t>::max)()
        || authority->owners.size() >= managed->limits.ownersPerAuthority) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (!managed->ownerRate.available(elapsed,managed->limits.ownerRotationsPerMinute,60000,managed->limits.ownerRotationBurst))
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    status = outputTokenShape(out,capacity,length); if (status != OFSN_OK) return status;
    requireAudit(*managed);
    auto& registry = authorityRegistry();
    if (registry.nextIdentity == (std::numeric_limits<uint64_t>::max)()) return OFSN_ERR_RESOURCE_EXHAUSTED;
    owner->instance = authority->instance; owner->incarnation = registry.nextIdentity;
    status = freshToken(&owner->token); if (status != OFSN_OK) return status;
    authority->owners.push_back(owner);
    try { registry.tokens.emplace(owner->token,ActiveToken{TokenKind::Owner,{},owner,{},{}}); }
    catch (...) { authority->owners.pop_back(); throw; }
    ++registry.nextIdentity; mutation(*managed);
    managed->ownerRate.consume(elapsed,managed->limits.ownerRotationsPerMinute,60000,managed->limits.ownerRotationBurst);
    recordAudit(*managed,"owner-created",owner.get());
    publishToken(owner->token,out,length); return OFSN_OK;
  });
}
ofsn_status_t ofsn_policy_query_v1(const uint8_t* token, uint64_t tokenLength,
    uint8_t* out, uint64_t capacity, uint64_t* length) {
  return boundary([&] {
    auto status = tokenShape(token,tokenLength); if (status != OFSN_OK) return status;
    if (!length) return OFSN_ERR_NULL_PTR;
    std::lock_guard lock(authorityRegistry().mutex); const auto authority = managedAuthority(token);
    const auto& managed = *authority->managed;
    const std::string result = "{\"schemaVersion\":\"1\",\"targetId\":" + quote(managed.targetId)
        + ",\"runtimeDomainId\":" + quote(managed.runtimeDomainId) + ",\"policyEpoch\":" + quote(managed.policyEpoch)
        + ",\"managerEpoch\":" + quote(managed.managerEpoch) + ",\"revision\":" + quote(std::to_string(managed.snapshot->revision))
        + ",\"authorityState\":" + quote(authority->closing ? "closing" : "active") + ",\"lastApplied\":"
        + (managed.lastResult.empty() ? "null" : managed.lastResult.substr(0,managed.lastResult.size()-1)) + "}\n";
    if (result.size() > managed.limits.managementResultBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    status = output(result,out,capacity,length); if (status == OFSN_OK) copy(result,out,length); return status;
  });
}
ofsn_status_t ofsn_policy_publish_v1(const uint8_t* token, uint64_t tokenLength,
    const uint8_t* json, uint64_t jsonLength, uint8_t* out, uint64_t capacity, uint64_t* length) {
  return boundary([&] {
    auto status = tokenShape(token,tokenLength); if (status != OFSN_OK) return status;
    if (!json || !length) return OFSN_ERR_NULL_PTR;
    std::shared_ptr<AuthorityState> authority;
    std::shared_ptr<const Snapshot> previous;
    uint64_t sequence = 0;
    MemoryLease memory;
    PrepareLease lease;
    {
      std::lock_guard lock(authorityRegistry().mutex); authority = managedAuthority(token);
      if (authority->closing) return OFSN_ERR_BUSY;
      if (authority->managed->prepareActive) return OFSN_ERR_BUSY;
      if (jsonLength > authority->managed->limits.policyJsonBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
      memory.bytes = jsonLength * 128 + authority->managed->limits.liveGrantsPerAuthority * 32 + 16384;
      if (!reserveBytes(*authority,memory.bytes)) { memory.bytes = 0; return OFSN_ERR_RESOURCE_EXHAUSTED; }
      memory.authority = authority;
      authority->managed->prepareActive = true; lease.managed = authority->managed;
      previous = authority->managed->snapshot; sequence = authority->managed->mutationSequence;
    }
    const auto managed = authority->managed;
    const auto value = parse(json,jsonLength,managed->limits.policyJsonBytes,managed->limits.jsonDepth,managed->limits.policyWorkingBytes);
    value.shape({"schemaVersion","targetId","policyEpoch","managerEpoch","candidateId","operationId","operationSequence","expectedRevision","snapshot"});
    if (value.at("schemaVersion").string() != "1" || value.at("targetId").string() != managed->targetId
        || value.at("policyEpoch").string() != managed->policyEpoch || value.at("managerEpoch").string() != managed->managerEpoch)
      return OFSN_ERR_PERMISSION_DENIED;
    if (!uuid(value.at("candidateId").string())) fail();
    const auto operationSequence = value.at("operationSequence").number();
    const auto operation = value.at("operationId").string();
    if (!operationSequence || operation != managed->managerEpoch + ':' + std::to_string(operationSequence) || operation.size() > 57) fail();
    const auto fingerprint = canonical(value);
    std::vector<std::shared_ptr<GrantState>> grants;
    grants.reserve(static_cast<size_t>(managed->limits.liveGrantsPerAuthority));
    uint64_t wall = 0, elapsed = 0;
    {
      std::lock_guard lock(authorityRegistry().mutex);
      if (!authority->alive || authority->closing) return OFSN_ERR_PERMISSION_DENIED;
      if (managed->lastOperation == operation) {
        if (managed->lastInput != fingerprint) return OFSN_ERR_INVALID_ARG;
        status = output(managed->lastResult,out,capacity,length);
        if (status == OFSN_OK) copy(managed->lastResult,out,length);
        return status;
      }
      if (operationSequence <= managed->highWater) return OFSN_ERR_BUSY;
      if (managed->snapshot != previous || sequence != managed->mutationSequence) return OFSN_ERR_BUSY;
      if (sequence == (std::numeric_limits<uint64_t>::max)() || previous->revision == (std::numeric_limits<uint64_t>::max)())
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (value.at("expectedRevision").number() != previous->revision) return OFSN_ERR_BUSY;
      if (!trustedNow(*managed,&wall,&elapsed)) return OFSN_ERR_PERMISSION_DENIED;
      for (const auto& owner : authority->owners) for (const auto& grant : owner->grants)
        if (grant->alive) {
          if (grants.size() == managed->limits.liveGrantsPerAuthority) return OFSN_ERR_RESOURCE_EXHAUSTED;
          grants.push_back(grant);
        }
    }
    auto candidate = parseSnapshot(value.at("snapshot"),*managed);
    if (candidate->revision != previous->revision + 1) fail();
    validateTransition(*previous,*candidate);
    std::vector<std::shared_ptr<GrantState>> retired;
    retired.reserve(static_cast<size_t>(managed->limits.liveGrantsPerAuthority));
    uint64_t steps = 0;
    for (const auto& grant : grants) if (invalidated(*grant,*candidate,*managed,wall,&steps)) retired.push_back(grant);
    grants.erase(std::remove_if(grants.begin(),grants.end(),[&](const auto& grant) {
      return std::find(retired.begin(),retired.end(),grant) != retired.end();
    }),grants.end());
    auto indices = sourceIndex(grants,managed->limits.policyWorkingBytes);
    auto result = resultJSON(*managed,value,previous->revision,retired.size());
    if (result.size() > managed->limits.managementResultBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    status = output(result,out,capacity,length); if (status != OFSN_OK) return status;
    auto lastInput = fingerprint, lastOperation = operation, lastResult = result;
    {
      std::lock_guard lock(authorityRegistry().mutex);
      if (!authority->alive || authority->closing) return OFSN_ERR_PERMISSION_DENIED;
      if (managed->snapshot != previous || managed->mutationSequence != sequence) return OFSN_ERR_BUSY;
      if (!trustedNow(*managed,&wall,&elapsed)) return OFSN_ERR_PERMISSION_DENIED;
      if (!managed->publishRate.available(elapsed,managed->limits.policyPublicationsPerSecond,1000,managed->limits.policyPublicationBurst))
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      const auto extra = candidate->bytes + indices.size() * 2048 + lastInput.size() * 2 + lastResult.size() * 2;
      if (!reserveBytes(*authority,extra)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      releaseBytes(*managed,extra);
      requireAudit(*managed);
      managed->snapshot.swap(candidate);
      managed->sources.swap(indices);
      for (const auto& grant : retired) deactivateGrant(grant);
      managed->lastInput.swap(lastInput); managed->lastOperation.swap(lastOperation); managed->lastResult.swap(lastResult);
      managed->highWater = operationSequence; mutation(*managed);
      managed->publishRate.consume(elapsed,managed->limits.policyPublicationsPerSecond,1000,managed->limits.policyPublicationBurst);
      recordAudit(*managed,"policy-applied");
      copy(result,out,length);
    }
    return OFSN_OK;
  });
}
