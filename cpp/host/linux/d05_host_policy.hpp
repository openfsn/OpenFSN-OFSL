#pragma once

#if defined(__linux__)

#include "../../runtime/ofsn_authority.h"
#include "../../runtime/ofsn_linux_d05_activation_internal.hpp"
#include "../../runtime/ofsn_policy.h"
#include "../../runtime/ofsn_policy_json.hpp"
#include "d05_message.hpp"

#include <algorithm>
#include <array>
#include <cerrno>
#include <cstdint>
#include <cstring>
#include <string>
#include <string_view>
#include <utility>
#include <sys/random.h>
#include <time.h>

namespace ofsl::host::linux_d05 {

namespace policy_json = ::ofsl::runtime::policy;
using ::ofsl::runtime::linux_d05::ActivationResult;
using ::ofsl::runtime::linux_d05::kD05TargetId;

struct ProtectedPolicy final {
  std::string issuer;
  std::string audience;
  std::string applicationId;
  std::string subjectId;
  std::string tenantJson;
  std::string groupsJson;
  std::string bindingsJson;
  std::string retiredIdsJson;
};

inline bool parse_protected_policy(std::string_view bytes, ProtectedPolicy& out) noexcept {
  if (bytes.empty() || bytes.size() > 1'048'576) return false;
  try {
    const auto value = policy_json::parse(reinterpret_cast<const std::uint8_t*>(bytes.data()),
        bytes.size(), 1'048'576, 32, 33'554'432);
    value.shape({"launchPrincipal", "groups", "bindings", "retiredIds"});
    const auto& principal = value.at("launchPrincipal");
    principal.shape({"issuer", "audience", "applicationId", "subjectId", "tenantId"});
    ProtectedPolicy result{};
    result.issuer = principal.at("issuer").string();
    result.audience = principal.at("audience").string();
    result.applicationId = principal.at("applicationId").string();
    result.subjectId = principal.at("subjectId").string();
    result.tenantJson = policy_json::canonical(principal.at("tenantId"));
    result.groupsJson = policy_json::canonical(value.at("groups"));
    result.bindingsJson = policy_json::canonical(value.at("bindings"));
    result.retiredIdsJson = policy_json::canonical(value.at("retiredIds"));
    out = std::move(result);
    return true;
  } catch (...) {
    return false;
  }
}

inline bool parse_unsigned_decimal(std::string_view text, std::uint64_t& out) noexcept {
  if (text.empty()) return false;
  std::uint64_t value = 0;
  for (const char digit : text) {
    if (digit < '0' || digit > '9') return false;
    const std::uint64_t part = static_cast<std::uint64_t>(digit - '0');
    if (value > (UINT64_MAX - part) / 10U) return false;
    value = value * 10U + part;
  }
  out = value;
  return true;
}

inline bool random_uuid(std::string& out) noexcept {
  std::array<std::uint8_t, 16> bytes{};
  if (getrandom(bytes.data(), bytes.size(), 0) != static_cast<ssize_t>(bytes.size())) return false;
  bytes[6] = static_cast<std::uint8_t>((bytes[6] & 0x0fU) | 0x40U);
  bytes[8] = static_cast<std::uint8_t>((bytes[8] & 0x3fU) | 0x80U);
  constexpr char hex[] = "0123456789abcdef";
  try {
    std::string value;
    value.reserve(36);
    for (std::size_t index = 0; index < bytes.size(); ++index) {
      if (index == 4 || index == 6 || index == 8 || index == 10) value.push_back('-');
      value.push_back(hex[bytes[index] >> 4]);
      value.push_back(hex[bytes[index] & 0x0fU]);
    }
    out.swap(value);
    return true;
  } catch (...) {
    return false;
  }
}

inline bool format_epoch_uuid(const std::array<std::uint8_t, 16>& bytes, std::string& out) noexcept {
  constexpr char hex[] = "0123456789abcdef";
  try {
    std::string value;
    value.reserve(36);
    for (std::size_t index = 0; index < bytes.size(); ++index) {
      if (index == 4 || index == 6 || index == 8 || index == 10) value.push_back('-');
      value.push_back(hex[bytes[index] >> 4]);
      value.push_back(hex[bytes[index] & 0x0fU]);
    }
    if (!policy_json::uuid(value)) return false;
    out.swap(value);
    return true;
  } catch (...) {
    return false;
  }
}

inline bool protected_policy_publish_json(const ProtectedPolicy& policy,
    const ActivationResult& activation, std::string& out) noexcept {
  if (std::any_of(activation.compatibilityId.begin(), activation.compatibilityId.end(), [](char value) {
        return !((value >= '0' && value <= '9') || (value >= 'a' && value <= 'f'));
      })) return false;
  std::array<std::uint8_t, 4096> queryBytes{};
  std::uint64_t queryLength = 0;
  if (ofsn_policy_query_v1(activation.authority.data(), activation.authority.size(),
          queryBytes.data(), queryBytes.size(), &queryLength) != OFSN_OK
      || queryLength == 0 || queryLength > queryBytes.size()) return false;
  try {
    const auto query = policy_json::parse(queryBytes.data(), queryLength, queryBytes.size(), 16, 262'144);
    query.shape({"schemaVersion", "targetId", "runtimeDomainId", "policyEpoch", "managerEpoch",
                 "revision", "authorityState", "lastApplied"});
    if (query.at("schemaVersion").string() != "1"
        || query.at("targetId").string() != kD05TargetId
        || query.at("authorityState").string() != "active") return false;
    const std::string policyEpoch = query.at("policyEpoch").string();
    const std::string managerEpoch = query.at("managerEpoch").string();
    const std::string revisionText = query.at("revision").string();
    std::uint64_t revision = 0;
    if (!policy_json::uuid(policyEpoch) || !policy_json::uuid(managerEpoch)
        || !parse_unsigned_decimal(revisionText, revision) || revision == UINT64_MAX) return false;
    std::string candidateId;
    if (!random_uuid(candidateId)) return false;
    const std::string operationId = managerEpoch + ":1";
    const std::uint64_t nextRevision = revision + 1;

    std::string snapshot;
    snapshot.reserve(policy.groupsJson.size() + policy.bindingsJson.size() + policy.retiredIdsJson.size() + 512);
    snapshot.append("{\"schemaVersion\":\"1\",\"targetId\":");
    snapshot.append(policy_json::quote(kD05TargetId));
    snapshot.append(",\"policyEpoch\":");
    snapshot.append(policy_json::quote(policyEpoch));
    snapshot.append(",\"revision\":");
    snapshot.append(policy_json::quote(std::to_string(nextRevision)));
    snapshot.append(",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":");
    snapshot.append(policy_json::quote(std::string_view(activation.compatibilityId.data(), activation.compatibilityId.size())));
    snapshot.append("},\"groups\":");
    snapshot.append(policy.groupsJson);
    snapshot.append(",\"bindings\":");
    snapshot.append(policy.bindingsJson);
    snapshot.append(",\"retiredIds\":");
    snapshot.append(policy.retiredIdsJson);
    snapshot.push_back('}');

    std::string publish;
    publish.reserve(snapshot.size() + 512);
    publish.append("{\"schemaVersion\":\"1\",\"targetId\":");
    publish.append(policy_json::quote(kD05TargetId));
    publish.append(",\"policyEpoch\":");
    publish.append(policy_json::quote(policyEpoch));
    publish.append(",\"managerEpoch\":");
    publish.append(policy_json::quote(managerEpoch));
    publish.append(",\"candidateId\":");
    publish.append(policy_json::quote(candidateId));
    publish.append(",\"operationId\":");
    publish.append(policy_json::quote(operationId));
    publish.append(",\"operationSequence\":\"1\",\"expectedRevision\":");
    publish.append(policy_json::quote(std::to_string(revision)));
    publish.append(",\"snapshot\":");
    publish.append(snapshot);
    publish.push_back('}');
    out.swap(publish);
    return true;
  } catch (...) {
    return false;
  }
}

inline bool publish_protected_policy(const ProtectedPolicy& policy,
    const ActivationResult& activation) noexcept {
  std::string input;
  if (!protected_policy_publish_json(policy, activation, input)) return false;
  std::array<std::uint8_t, 4096> result{};
  std::uint64_t resultLength = 0;
  return ofsn_policy_publish_v1(activation.authority.data(), activation.authority.size(),
      reinterpret_cast<const std::uint8_t*>(input.data()), input.size(),
      result.data(), result.size(), &resultLength) == OFSN_OK && resultLength != 0;
}

struct IssuedGrant final {
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> token{};
  std::uint64_t generation = 0;
  bool active = false;
};

class ManagedHostAuthorization final {
public:
  ManagedHostAuthorization() noexcept = default;
  ManagedHostAuthorization(const ManagedHostAuthorization&) = delete;
  ManagedHostAuthorization& operator=(const ManagedHostAuthorization&) = delete;

  bool initialize(const ActivationResult& activation, const ProtectedPolicy& policy,
                  std::string_view resourceDomain, std::string_view databaseUri,
                  const std::array<std::uint8_t, 16>& epoch,
                  std::uint64_t maxSessionTtlMs, std::uint64_t maxGrantTtlMs,
                  std::uint64_t contextsPerOwner) noexcept {
    authority_ = activation.authority;
    authorityActive_ = true;
    if (!publish_protected_policy(policy, activation)) return false;
    if (maxSessionTtlMs == 0 || maxGrantTtlMs == 0 || contextsPerOwner == 0) return false;

    timespec wall{};
    if (clock_gettime(CLOCK_REALTIME, &wall) != 0 || wall.tv_sec < 0 || wall.tv_nsec < 0
        || wall.tv_nsec >= 1'000'000'000L) return false;
    const std::uint64_t seconds = static_cast<std::uint64_t>(wall.tv_sec);
    if (seconds > (UINT64_MAX - static_cast<std::uint64_t>(wall.tv_nsec / 1'000'000L)) / 1000U) return false;
    const std::uint64_t authenticatedAt = seconds * 1000U + static_cast<std::uint64_t>(wall.tv_nsec / 1'000'000L);
    if (authenticatedAt > UINT64_MAX - maxSessionTtlMs) return false;
    const std::uint64_t validUntil = authenticatedAt + maxSessionTtlMs;
    const std::uint64_t grantTtlMs = std::min(maxSessionTtlMs, maxGrantTtlMs);
    if (authenticatedAt > UINT64_MAX - grantTtlMs) return false;
    const std::uint64_t grantValidUntil = authenticatedAt + grantTtlMs;
    const std::uint64_t maximumContexts = std::min<std::uint64_t>(contextsPerOwner, contexts_.size());
    std::string sessionId;
    if (!format_epoch_uuid(epoch, sessionId)) return false;

    try {
      std::string ownerJson;
      ownerJson.reserve(1024 + policy.issuer.size() + policy.audience.size()
          + policy.applicationId.size() + policy.subjectId.size() + resourceDomain.size());
      ownerJson.append("{\"schemaVersion\":\"1\",\"principal\":{\"issuer\":");
      ownerJson.append(policy_json::quote(policy.issuer));
      ownerJson.append(",\"audience\":");
      ownerJson.append(policy_json::quote(policy.audience));
      ownerJson.append(",\"applicationId\":");
      ownerJson.append(policy_json::quote(policy.applicationId));
      ownerJson.append(",\"subjectId\":");
      ownerJson.append(policy_json::quote(policy.subjectId));
      ownerJson.append(",\"tenantId\":");
      ownerJson.append(policy.tenantJson);
      ownerJson.append(",\"sessionId\":");
      ownerJson.append(policy_json::quote(sessionId));
      ownerJson.append(",\"authenticatedAtMs\":");
      ownerJson.append(policy_json::quote(std::to_string(authenticatedAt)));
      ownerJson.append(",\"validUntilMs\":");
      ownerJson.append(policy_json::quote(std::to_string(validUntil)));
      ownerJson.append("},\"resourceDomain\":");
      ownerJson.append(policy_json::quote(resourceDomain));
      ownerJson.append(",\"maximumContexts\":");
      ownerJson.append(policy_json::quote(std::to_string(maximumContexts)));
      ownerJson.push_back('}');

      std::uint64_t ownerLength = 0;
      const auto status = ofsn_resource_owner_create_managed_v1(authority_.data(), authority_.size(),
          reinterpret_cast<const std::uint8_t*>(ownerJson.data()), ownerJson.size(),
          owner_.data(), owner_.size(), &ownerLength);
      if (status != OFSN_OK || ownerLength != owner_.size()) return false;
      ownerActive_ = true;

      constexpr std::array<const char*, 4> scopes{{
        "database.open", "database.transaction", "database.query", "database.execute"}};
      std::uint64_t contextCount = 0;
      for (std::size_t index = 0; index < scopes.size(); ++index) {
        if (contextCount >= maximumContexts) continue;
        std::string json = "[\"";
        json.append(scopes[index]);
        json.append("\"]");
        IssuedGrant grant{};
        std::uint64_t grantLength = 0;
        const auto issued = ofsn_grant_issue_v1(authority_.data(), authority_.size(), owner_.data(), owner_.size(),
            databaseUri.data(), databaseUri.size(), OFSN_GRANT_SCOPE_EXACT,
            reinterpret_cast<const std::uint8_t*>(json.data()), json.size(), grantValidUntil,
            grant.token.data(), grant.token.size(), &grantLength, &grant.generation);
        if (issued == OFSN_ERR_PERMISSION_DENIED) continue;
        if (issued != OFSN_OK || grantLength != grant.token.size() || grant.generation == 0) return false;
        grant.active = true;
        grants_[index] = grant;
        const auto bound = ofsn_verified_context_bind_v1(authority_.data(), authority_.size(),
            owner_.data(), owner_.size(), grants_[index].token.data(), grants_[index].token.size(),
            grants_[index].generation, &contexts_[index]);
        if (bound != OFSN_OK || contexts_[index] == nullptr) return false;
        ++contextCount;
      }
      return true;
    } catch (...) {
      return false;
    }
  }

  const std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES>& authority() const noexcept { return authority_; }
  const std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES>& owner() const noexcept { return owner_; }
  const std::array<ofsn_context_t*, 4>& contexts() const noexcept { return contexts_; }

  bool revoke_grants_and_destroy_contexts() noexcept {
    bool valid = true;
    if (authorityActive_) {
      for (IssuedGrant& grant : grants_) {
        if (!grant.active) continue;
        std::uint64_t generation = 0;
        const auto status = ofsn_grant_revoke_v1(authority_.data(), authority_.size(),
            grant.token.data(), grant.token.size(), grant.generation, &generation);
        if (status != OFSN_OK) valid = false;
        else grant.active = false;
      }
    }
    if (ownerActive_) {
      for (ofsn_context_t*& context : contexts_) {
        if (context == nullptr) continue;
        if (ofsn_verified_context_destroy_v1(owner_.data(), owner_.size(), &context) != OFSN_OK) valid = false;
      }
    }
    return valid;
  }

  bool shutdown_owner_and_authority() noexcept {
    if (ownerActive_) {
      const auto status = ofsn_resource_owner_shutdown_v1(owner_.data(), owner_.size());
      if (status == OFSN_OK) ownerActive_ = false;
      else return false;
    }
    if (authorityActive_) {
      const auto status = ofsn_host_authority_shutdown_v1(authority_.data(), authority_.size());
      if (status == OFSN_OK) authorityActive_ = false;
      else return false;
    }
    return true;
  }

  bool active() const noexcept { return authorityActive_; }

private:
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> authority_{};
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> owner_{};
  std::array<IssuedGrant, 4> grants_{};
  std::array<ofsn_context_t*, 4> contexts_{};
  bool authorityActive_ = false;
  bool ownerActive_ = false;
};

}  // namespace ofsl::host::linux_d05

#endif  // defined(__linux__)
