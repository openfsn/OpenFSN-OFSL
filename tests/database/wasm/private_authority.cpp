// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-security
// 仅编入 G0 验证 target；同一生产 registry 内创建受控测试身份，不改变生产 Provider。
#include "../managed_authority_fixture.hpp"

#include <algorithm>
#include <cstdint>
#include <mutex>

extern "C" int ofsl_database_opfs_validation_ready();
namespace {
using ofsl::test::Token;
Token authority{}, owner{}, grant{};
std::uint64_t generation = 0;
bool started = false;
constexpr char uri[] = "datafile://database/matrix";
constexpr char scopes[] = "[\"database.execute\",\"database.info\",\"database.open\","
    "\"database.query\",\"database.schema\",\"database.transaction\"]";

ofsn_status_t cleanup() noexcept {
  ofsn_status_t first = OFSN_OK;
  const auto record = [&](ofsn_status_t result) { if (first == OFSN_OK && result != OFSN_OK) first = result; };
  if (!ofsl::test::zero(grant)) {
    std::uint64_t next = 0;
    record(ofsn_grant_revoke_v1(authority.data(), authority.size(), grant.data(), grant.size(), generation, &next));
  }
  if (!ofsl::test::zero(owner)) record(ofsn_resource_owner_shutdown_v1(owner.data(), owner.size()));
  if (!ofsl::test::zero(authority)) record(ofsn_host_authority_shutdown_v1(authority.data(), authority.size()));
  return first;
}
}  // namespace

// 返回真实 authority/owner/grant 的字节副本和 generation，只供当前 Worker 的原 Runtime bind 使用。
// 一旦失败须终止该 Worker：私有 mapping 没有取消入口，不能在同一实例重试。
extern "C" int ofsl_database_g0_authority_start(const char* path, std::uint8_t* tokens,
    std::uint64_t* outGeneration) noexcept {
  if (!path || !tokens || !outGeneration) return OFSN_ERR_NULL_PTR;
  if (!ofsl_database_opfs_validation_ready()) return OFSN_ERR_NOT_SUPPORTED;
  if (started) return OFSN_ERR_BUSY;
  started = true;
  try {
    std::uint64_t length = 0;
    auto status = ofsl::test::bindFunctionalAuthority(authority.data(), authority.size(), &length);
    if (status == OFSN_OK && length != authority.size()) status = OFSN_ERR_INTERNAL;
    const auto wall = ofsl::runtime::policy::wallMs();
    if (status == OFSN_OK && !wall) status = OFSN_ERR_INTERNAL;
    if (status == OFSN_OK) ofsl::test::database::setup(authority,uri,path,wall+300000);
    if (status == OFSN_OK) status = ofsl::test::database::createOwner(authority,owner,wall+300000,64);
    if (status == OFSN_OK && length != owner.size()) status = OFSN_ERR_INTERNAL;
    if (status == OFSN_OK) status = ofsn_grant_issue_v1(authority.data(), authority.size(), owner.data(), owner.size(),
        uri, sizeof(uri) - 1, OFSN_GRANT_SCOPE_EXACT, reinterpret_cast<const std::uint8_t*>(scopes),
        sizeof(scopes) - 1, wall+60000, grant.data(), grant.size(), &length, &generation);
    if (status == OFSN_OK && (length != grant.size() || generation == 0)) status = OFSN_ERR_INTERNAL;
    if (status != OFSN_OK) { (void)cleanup(); return status; }
    std::copy(authority.begin(), authority.end(), tokens);
    std::copy(owner.begin(), owner.end(), tokens + authority.size());
    std::copy(grant.begin(), grant.end(), tokens + authority.size() + owner.size());
    *outGeneration = generation;
    return OFSN_OK;
  } catch (...) {
    const auto status = ofsl::runtime::statusFromException(std::current_exception());
    (void)cleanup();
    return status;
  }
}

extern "C" int ofsl_database_g0_authority_stop() noexcept { return cleanup(); }
