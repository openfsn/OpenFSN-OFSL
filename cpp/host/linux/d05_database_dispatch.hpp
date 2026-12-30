#pragma once

#if defined(__linux__)

#include "d05_database_response.hpp"
#include "d05_message.hpp"
#include "d05_terminal_record.hpp"
#include "ofsn_authority.h"
#include "ofsn_database.h"
#include "ofsn_random.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace ofsl::host::linux_d05 {

inline constexpr std::uint32_t kDatabaseOpcodeSessionOpen = 1;
inline constexpr std::uint32_t kDatabaseOpcodeRepositoryGet = 2;
inline constexpr std::uint32_t kDatabaseOpcodeSessionBegin = 3;
inline constexpr std::uint32_t kDatabaseOpcodeSessionCommit = 4;
inline constexpr std::uint32_t kDatabaseOpcodeSessionRollback = 5;
inline constexpr std::uint32_t kDatabaseOpcodeSessionDispose = 6;
inline constexpr std::uint32_t kDatabaseOpcodeRepositoryFind = 7;
inline constexpr std::uint32_t kDatabaseOpcodeRepositoryInsert = 8;
inline constexpr std::uint32_t kDatabaseOpcodeRepositoryUpdate = 9;
inline constexpr std::uint32_t kDatabaseOpcodeRepositoryRemove = 10;
inline constexpr std::uint32_t kDatabaseOpcodeRepositoryDispose = 11;

struct TransportWatch final {
  bool (*check)(void*) noexcept = nullptr;
  void* user_data = nullptr;
};

// 每个已认证会话独占一个 dispatcher；resource ID 和异步 operation 均不跨会话复用。
class DatabaseDispatcher final {
public:
  DatabaseDispatcher() noexcept = default;
  DatabaseDispatcher(const DatabaseDispatcher&) = delete;
  DatabaseDispatcher& operator=(const DatabaseDispatcher&) = delete;
  DatabaseDispatcher(DatabaseDispatcher&&) = delete;
  DatabaseDispatcher& operator=(DatabaseDispatcher&&) = delete;

  ofsn_status_t initialize(
      const std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES>& authority,
      const std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES>& owner,
      std::string_view logical_database_id,
      std::string_view database_uri,
      const std::array<ofsn_context_t*, 4>& contexts) noexcept {
    if (initialized_ || shutdown_complete_) return OFSN_ERR_BUSY;
    if (logical_database_id.empty() || logical_database_id.size() > 64
        || database_uri.empty() || database_uri.size() > kMaximumRequestBytes
        || logical_database_id.find('\0') != std::string_view::npos
        || database_uri.find('\0') != std::string_view::npos
        || allZero(authority) || allZero(owner)) return OFSN_ERR_INVALID_ARG;

    try {
      std::string logical_id_copy(logical_database_id);
      std::string uri_copy(database_uri);
      authority_ = authority;
      owner_ = owner;
      logical_database_id_ = std::move(logical_id_copy);
      database_uri_ = std::move(uri_copy);
      contexts_ = contexts;
      initialized_ = true;
      return OFSN_OK;
    } catch (...) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }

  ofsn_status_t dispatch(const LogicalMessage& request, LogicalMessage& response,
                         TransportWatch watch) noexcept {
    if (!initialized_ || shutting_down_ || shutdown_complete_ || allZero(authority_) || allZero(owner_)
        || logical_database_id_.empty() || database_uri_.empty()) return OFSN_ERR_NOT_INITIALIZED;
    if (pending_.kind != OperationKind::None) return OFSN_ERR_BUSY;
    if (watch.check == nullptr) return OFSN_ERR_INVALID_ARG;
    if (!watch.check(watch.user_data)) {
      shutting_down_ = true;
      return OFSN_ERR_TIMEOUT;
    }

    if (request.header.type != kRequestType || request.header.operation_id <= kStartupOperationId
        || request.header.sequence == 0 || request.header.fragment_index != 0
        || request.header.fragment_count == 0 || request.header.flags != 0
        || request.header.logical_total != request.bytes.size()
        || request.bytes.size() < kApplicationEnvelopeBytes
        || request.bytes.size() > kMaximumRequestBytes) return OFSN_ERR_INVALID_ARG;

    ApplicationEnvelope envelope{};
    if (!decode_application_envelope(request, envelope))
      return statusResponse(request, response, OFSN_ERR_INVALID_ARG, 0);

    if (hasOperationId(request.header.operation_id))
      return statusResponse(request, response, OFSN_DATABASE_ERR_OUTCOME_UNKNOWN, envelope.resource_id);
    if (operation_id_count_ >= operation_ids_.size())
      return statusResponse(request, response, OFSN_ERR_RESOURCE_EXHAUSTED, envelope.resource_id);
    operation_ids_[operation_id_count_++] = request.header.operation_id;

    if (envelope.status != OFSN_OK)
      return statusResponse(request, response, OFSN_ERR_INVALID_ARG, envelope.resource_id);
    if (request.header.opcode < kDatabaseOpcodeSessionOpen
        || request.header.opcode > kDatabaseOpcodeRepositoryDispose)
      return statusResponse(request, response, OFSN_ERR_NOT_SUPPORTED, envelope.resource_id);

    const auto shape_status = validateRequestShape(request.header.opcode, envelope);
    if (shape_status != OFSN_OK)
      return statusResponse(request, response, shape_status, envelope.resource_id);

    const auto input = request.bytes.data() + kApplicationEnvelopeBytes;
    const auto scope_status = checkScope(request.header.opcode);
    if (scope_status != OFSN_OK)
      return statusResponse(request, response, scope_status, envelope.resource_id);

    ResourceEntry* resource = nullptr;
    if (request.header.opcode == kDatabaseOpcodeSessionOpen) {
      if (envelope.resource_id != 0)
        return statusResponse(request, response, OFSN_ERR_INVALID_ARG, envelope.resource_id);
      if (!sameBytes(input, envelope.part1_length, logical_database_id_))
        return statusResponse(request, response, OFSN_ERR_PERMISSION_DENIED, envelope.resource_id);
    } else if (request.header.opcode == kDatabaseOpcodeRepositoryGet
        || request.header.opcode == kDatabaseOpcodeSessionBegin
        || request.header.opcode == kDatabaseOpcodeSessionCommit
        || request.header.opcode == kDatabaseOpcodeSessionRollback
        || request.header.opcode == kDatabaseOpcodeSessionDispose) {
      resource = findResource(envelope.resource_id, ResourceKind::Session);
      if (resource == nullptr)
        return statusResponse(request, response, OFSN_ERR_INVALID_ARG, envelope.resource_id);
    } else {
      resource = findResource(envelope.resource_id, ResourceKind::Repository);
      if (resource == nullptr)
        return statusResponse(request, response, OFSN_ERR_INVALID_ARG, envelope.resource_id);
      if (findResource(resource->parent_id, ResourceKind::Session) == nullptr)
        return statusResponse(request, response, OFSN_ERR_INVALID_ARG, envelope.resource_id);
    }

    if (request.header.opcode == kDatabaseOpcodeSessionDispose) {
      if (hasRepositories(envelope.resource_id))
        return statusResponse(request, response, OFSN_ERR_BUSY, envelope.resource_id);
      const auto status = ofsn_database_session_dispose(resource->session);
      if (status == OFSN_OK) clearResource(*resource);
      return statusResponse(request, response, status, envelope.resource_id);
    }
    if (request.header.opcode == kDatabaseOpcodeRepositoryDispose) {
      const auto status = ofsn_database_repository_dispose(resource->repository);
      if (status == OFSN_OK) clearResource(*resource);
      return statusResponse(request, response, status, envelope.resource_id);
    }

    std::size_t reserved_slot = kMaximumSessionOperations;
    std::uint64_t result_resource_id = envelope.resource_id;
    if (request.header.opcode == kDatabaseOpcodeSessionOpen
        || request.header.opcode == kDatabaseOpcodeRepositoryGet) {
      std::uint64_t candidate = 0;
      const auto reserve_status = reserveResource(&reserved_slot, &candidate);
      if (reserve_status != OFSN_OK)
        return statusResponse(request, response, reserve_status, envelope.resource_id);
      result_resource_id = candidate;
    }

    OperationKind kind = OperationKind::None;
    void* operation = nullptr;
    ofsn_status_t start_status = OFSN_ERR_INTERNAL;
    switch (request.header.opcode) {
      case kDatabaseOpcodeSessionOpen: {
        ofsn_database_session_open_operation_t* typed = nullptr;
        start_status = ofsn_database_session_open(contexts_[0],
            logical_database_id_.data(), logical_database_id_.size(),
            input + envelope.part1_length, envelope.part2_length, &typed);
        operation = typed;
        kind = OperationKind::SessionOpen;
        break;
      }
      case kDatabaseOpcodeRepositoryGet: {
        ofsn_database_repository_get_operation_t* typed = nullptr;
        start_status = ofsn_database_repository_get(contexts_[0], resource->session,
            reinterpret_cast<const char*>(input), envelope.part1_length, &typed);
        operation = typed;
        kind = OperationKind::RepositoryGet;
        break;
      }
      case kDatabaseOpcodeSessionBegin: {
        ofsn_database_session_begin_operation_t* typed = nullptr;
        start_status = ofsn_database_session_begin(contexts_[1], resource->session, &typed);
        operation = typed;
        kind = OperationKind::SessionBegin;
        break;
      }
      case kDatabaseOpcodeSessionCommit: {
        ofsn_database_session_commit_operation_t* typed = nullptr;
        start_status = ofsn_database_session_commit(contexts_[1], resource->session, &typed);
        operation = typed;
        kind = OperationKind::SessionCommit;
        break;
      }
      case kDatabaseOpcodeSessionRollback: {
        ofsn_database_session_rollback_operation_t* typed = nullptr;
        start_status = ofsn_database_session_rollback(contexts_[1], resource->session, &typed);
        operation = typed;
        kind = OperationKind::SessionRollback;
        break;
      }
      case kDatabaseOpcodeRepositoryFind: {
        ofsn_database_repository_find_operation_t* typed = nullptr;
        start_status = ofsn_database_repository_find(contexts_[2], resource->repository,
            input, envelope.part1_length, &typed);
        operation = typed;
        kind = OperationKind::RepositoryFind;
        break;
      }
      case kDatabaseOpcodeRepositoryInsert: {
        ofsn_database_repository_insert_operation_t* typed = nullptr;
        start_status = ofsn_database_repository_insert(contexts_[3], resource->repository,
            input, envelope.part1_length, &typed);
        operation = typed;
        kind = OperationKind::RepositoryInsert;
        break;
      }
      case kDatabaseOpcodeRepositoryUpdate: {
        ofsn_database_repository_update_operation_t* typed = nullptr;
        start_status = ofsn_database_repository_update(contexts_[3], resource->repository,
            input, envelope.part1_length,
            input + envelope.part1_length, envelope.part2_length, &typed);
        operation = typed;
        kind = OperationKind::RepositoryUpdate;
        break;
      }
      case kDatabaseOpcodeRepositoryRemove: {
        ofsn_database_repository_remove_operation_t* typed = nullptr;
        start_status = ofsn_database_repository_remove(contexts_[3], resource->repository,
            input, envelope.part1_length, &typed);
        operation = typed;
        kind = OperationKind::RepositoryRemove;
        break;
      }
      default:
        releaseReservation(reserved_slot);
        return statusResponse(request, response, OFSN_ERR_NOT_SUPPORTED, envelope.resource_id);
    }

    if (operation == nullptr) {
      releaseReservation(reserved_slot);
      const auto status = start_status == OFSN_OK ? OFSN_ERR_INTERNAL : start_status;
      return statusResponse(request, response, status, envelope.resource_id);
    }

    pending_.terminal.begin(request.header.operation_id,
        request.header.opcode == kDatabaseOpcodeRepositoryInsert
        || request.header.opcode == kDatabaseOpcodeRepositoryUpdate
        || request.header.opcode == kDatabaseOpcodeRepositoryRemove);
    if (start_status != OFSN_OK) {
      pending_.kind = kind;
      pending_.handle = operation;
      pending_.reserved_slot = reserved_slot;
      pending_.candidate_resource_id = result_resource_id;
      pending_.parent_resource_id = request.header.opcode == kDatabaseOpcodeRepositoryGet
          ? envelope.resource_id : 0;
      pending_.response_resource_id = envelope.resource_id;
      shutting_down_ = true;
      return start_status;
    }

    pending_.kind = kind;
    pending_.handle = operation;
    pending_.reserved_slot = reserved_slot;
    pending_.candidate_resource_id = result_resource_id;
    pending_.parent_resource_id = request.header.opcode == kDatabaseOpcodeRepositoryGet
        ? envelope.resource_id : 0;
    pending_.response_resource_id = envelope.resource_id;

    return waitAndReply(watch, request, response);
  }

  ofsn_status_t shutdown() noexcept {
    if (shutdown_complete_) return OFSN_OK;
    if (!initialized_) {
      shutdown_complete_ = true;
      return OFSN_OK;
    }
    shutting_down_ = true;

    while (pending_.kind != OperationKind::None) {
      if (pending_.terminal.taken) {
        pending_.terminal.recordKnown("shutdown_drain", "not_sent");
        const auto destroy_status = destroyPending();
        if (destroy_status != OFSN_OK) return destroy_status;
        continue;
      }
      ofsn_database_operation_state_t state = OFSN_DATABASE_OPERATION_PENDING;
      const auto poll_status = pollPending(&state);
      if (poll_status != OFSN_OK) {
        pending_.terminal.recordUnknown("shutdown_poll_unknown");
        return poll_status;
      }
      if (state == OFSN_DATABASE_OPERATION_PENDING) {
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
        continue;
      }
      if (!terminal(state)) {
        pending_.terminal.recordUnknown("shutdown_state_unknown");
        return OFSN_ERR_INTERNAL;
      }

      const auto take_status = takePending(nullptr);
      if (!pending_.terminal.taken) {
        pending_.terminal.recordUnknown("shutdown_take_unknown");
        return take_status;
      }
      pending_.terminal.recordKnown("shutdown_drain", "not_sent");
      const auto destroy_status = destroyPending();
      if (destroy_status != OFSN_OK) return destroy_status;
    }

    ofsn_status_t first_error = OFSN_OK;
    for (auto& resource : resources_) {
      if (!resource.active || resource.kind != ResourceKind::Repository) continue;
      const auto status = ofsn_database_repository_dispose(resource.repository);
      if (status == OFSN_OK) clearResource(resource);
      else if (first_error == OFSN_OK) first_error = status;
    }

    for (auto& resource : resources_) {
      if (!resource.active || resource.kind != ResourceKind::Session) continue;
      if (hasRepositories(resource.id)) {
        if (first_error == OFSN_OK) first_error = OFSN_ERR_BUSY;
        continue;
      }
      const auto status = ofsn_database_session_dispose(resource.session);
      if (status == OFSN_OK) clearResource(resource);
      else if (first_error == OFSN_OK) first_error = status;
    }

    if (first_error != OFSN_OK) return first_error;
    for (const auto& resource : resources_) {
      if (resource.active || resource.reserved) return OFSN_ERR_BUSY;
    }
    contexts_.fill(nullptr);
    database_uri_.clear();
    logical_database_id_.clear();
    shutdown_complete_ = true;
    return OFSN_OK;
  }

  bool hasPendingOrRepositories() const noexcept {
    if (pending_.kind != OperationKind::None) return true;
    for (const auto& r : resources_) {
      if (r.reserved || (r.active && r.kind != ResourceKind::Session)) return true;
    }
    return false;
  }

  void clearAfterOwnerShutdown() noexcept {
    for (auto& r : resources_) clearResource(r);
    contexts_.fill(nullptr);
    database_uri_.clear();
    logical_database_id_.clear();
    shutdown_complete_ = true;
  }

private:
  enum class ResourceKind : std::uint8_t { None, Session, Repository };
  enum class OperationKind : std::uint8_t {
    None,
    SessionOpen,
    RepositoryGet,
    SessionBegin,
    SessionCommit,
    SessionRollback,
    RepositoryFind,
    RepositoryInsert,
    RepositoryUpdate,
    RepositoryRemove,
  };

  struct ResourceEntry final {
    bool active = false;
    bool reserved = false;
    ResourceKind kind = ResourceKind::None;
    std::uint64_t id = 0;
    std::uint64_t parent_id = 0;
    ofsn_database_session_t* session = nullptr;
    ofsn_database_repository_t* repository = nullptr;
  };

  struct PendingOperation final {
    OperationKind kind = OperationKind::None;
    void* handle = nullptr;
    std::size_t reserved_slot = kMaximumSessionOperations;
    std::uint64_t candidate_resource_id = 0;
    std::uint64_t parent_resource_id = 0;
    std::uint64_t response_resource_id = 0;
    DatabaseTerminalRecord terminal{};
  };

  struct OperationResult final {
    std::uint64_t resource_id = 0;
    std::vector<std::uint8_t> part1;
    bool has_part1 = false;
  };

  static bool allZero(const std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES>& token) noexcept {
    return std::all_of(token.begin(), token.end(), [](std::uint8_t byte) { return byte == 0; });
  }

  static bool sameBytes(const std::uint8_t* bytes, std::size_t length,
                        std::string_view expected) noexcept {
    return bytes != nullptr && length == expected.size()
        && (length == 0 || std::memcmp(bytes, expected.data(), length) == 0);
  }

  static bool terminal(ofsn_database_operation_state_t state) noexcept {
    return state == OFSN_DATABASE_OPERATION_READY
        || state == OFSN_DATABASE_OPERATION_FAILED
        || state == OFSN_DATABASE_OPERATION_CANCELLED;
  }

  static std::string_view requiredScope(std::uint32_t opcode) noexcept {
    switch (opcode) {
      case kDatabaseOpcodeSessionOpen:
      case kDatabaseOpcodeRepositoryGet: return "database.open";
      case kDatabaseOpcodeSessionBegin:
      case kDatabaseOpcodeSessionCommit:
      case kDatabaseOpcodeSessionRollback: return "database.transaction";
      case kDatabaseOpcodeRepositoryFind: return "database.query";
      case kDatabaseOpcodeRepositoryInsert:
      case kDatabaseOpcodeRepositoryUpdate:
      case kDatabaseOpcodeRepositoryRemove: return "database.execute";
      default: return {};
    }
  }

  ofsn_status_t checkScope(std::uint32_t opcode) const noexcept {
    const auto scope = requiredScope(opcode);
    if (scope.empty()) return OFSN_OK;
    const std::size_t index = opcode == kDatabaseOpcodeSessionOpen
            || opcode == kDatabaseOpcodeRepositoryGet ? 0
        : opcode == kDatabaseOpcodeSessionBegin || opcode == kDatabaseOpcodeSessionCommit
            || opcode == kDatabaseOpcodeSessionRollback ? 1
        : opcode == kDatabaseOpcodeRepositoryFind ? 2 : 3;
    const auto* context = contexts_[index];
    if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
    std::int32_t allowed = 0;
    const auto status = ofsn_context_has_permission(context, scope.data(), scope.size(), &allowed);
    if (status != OFSN_OK) return status;
    return allowed == 1 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  }

  static ofsn_status_t validateRequestShape(std::uint32_t opcode,
                                             const ApplicationEnvelope& envelope) noexcept {
    const bool no_parts = envelope.part1_length == 0 && envelope.part2_length == 0;
    switch (opcode) {
      case kDatabaseOpcodeSessionOpen:
        return envelope.part1_length > 0 && envelope.part1_length <= 64 && envelope.part2_length > 0
            ? OFSN_OK : OFSN_ERR_INVALID_ARG;
      case kDatabaseOpcodeRepositoryGet:
        return envelope.part1_length > 0 && envelope.part1_length <= 64 && envelope.part2_length == 0
            ? OFSN_OK : OFSN_ERR_INVALID_ARG;
      case kDatabaseOpcodeSessionBegin:
      case kDatabaseOpcodeSessionCommit:
      case kDatabaseOpcodeSessionRollback:
      case kDatabaseOpcodeSessionDispose:
      case kDatabaseOpcodeRepositoryDispose:
        return no_parts ? OFSN_OK : OFSN_ERR_INVALID_ARG;
      case kDatabaseOpcodeRepositoryFind:
      case kDatabaseOpcodeRepositoryInsert:
      case kDatabaseOpcodeRepositoryRemove:
        return envelope.part1_length > 0 && envelope.part2_length == 0
            ? OFSN_OK : OFSN_ERR_INVALID_ARG;
      case kDatabaseOpcodeRepositoryUpdate:
        return envelope.part1_length > 0 && envelope.part2_length > 0
            ? OFSN_OK : OFSN_ERR_INVALID_ARG;
      default:
        return OFSN_ERR_NOT_SUPPORTED;
    }
  }

  bool hasOperationId(std::uint64_t operation_id) const noexcept {
    return std::find(operation_ids_.begin(), operation_ids_.begin() + operation_id_count_, operation_id)
        != operation_ids_.begin() + operation_id_count_;
  }

  ResourceEntry* findResource(std::uint64_t id, ResourceKind kind) noexcept {
    if (id == 0) return nullptr;
    for (auto& resource : resources_) {
      if (resource.active && resource.id == id && resource.kind == kind) return &resource;
    }
    return nullptr;
  }

  bool hasRepositories(std::uint64_t session_id) const noexcept {
    for (const auto& resource : resources_) {
      if (resource.active && resource.kind == ResourceKind::Repository
          && resource.parent_id == session_id) return true;
    }
    return false;
  }

  static void clearResource(ResourceEntry& resource) noexcept {
    resource = {};
  }

  void releaseReservation(std::size_t slot) noexcept {
    if (slot < resources_.size() && resources_[slot].reserved && !resources_[slot].active)
      resources_[slot] = {};
  }

  ofsn_status_t reserveResource(std::size_t* out_slot, std::uint64_t* out_id) noexcept {
    if (out_slot == nullptr || out_id == nullptr) return OFSN_ERR_NULL_PTR;
    if (issued_resource_id_count_ >= issued_resource_ids_.size()) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::size_t slot = resources_.size();
    for (std::size_t index = 0; index < resources_.size(); ++index) {
      if (!resources_[index].active && !resources_[index].reserved) {
        slot = index;
        break;
      }
    }
    if (slot == resources_.size()) return OFSN_ERR_RESOURCE_EXHAUSTED;

    for (unsigned attempt = 0; attempt < 8; ++attempt) {
      std::uint64_t candidate = 0;
      const auto status = ofsn_random_fill(reinterpret_cast<std::uint8_t*>(&candidate), sizeof(candidate));
      if (status != OFSN_OK) return status;
      if (candidate == 0 || hasIssuedResourceId(candidate)) continue;
      resources_[slot].reserved = true;
      *out_slot = slot;
      *out_id = candidate;
      return OFSN_OK;
    }
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  bool hasIssuedResourceId(std::uint64_t id) const noexcept {
    return std::find(issued_resource_ids_.begin(),
        issued_resource_ids_.begin() + issued_resource_id_count_, id)
        != issued_resource_ids_.begin() + issued_resource_id_count_;
  }

  ofsn_status_t publishResource(std::size_t slot, std::uint64_t id, ResourceKind kind,
                                std::uint64_t parent_id, void* handle) noexcept {
    if (slot >= resources_.size() || id == 0 || kind == ResourceKind::None || handle == nullptr
        || !resources_[slot].reserved || resources_[slot].active
        || hasIssuedResourceId(id) || issued_resource_id_count_ >= issued_resource_ids_.size())
      return OFSN_ERR_INTERNAL;
    auto& entry = resources_[slot];
    entry.reserved = false;
    entry.active = true;
    entry.kind = kind;
    entry.id = id;
    entry.parent_id = parent_id;
    if (kind == ResourceKind::Session) entry.session = static_cast<ofsn_database_session_t*>(handle);
    else entry.repository = static_cast<ofsn_database_repository_t*>(handle);
    issued_resource_ids_[issued_resource_id_count_++] = id;
    return OFSN_OK;
  }

  void retainUnexposedResource(std::size_t slot, ResourceKind kind,
                               std::uint64_t parent_id, void* handle) noexcept {
    if (slot >= resources_.size() || handle == nullptr || !resources_[slot].reserved
        || resources_[slot].active) return;
    auto& entry = resources_[slot];
    entry.reserved = false;
    entry.active = true;
    entry.kind = kind;
    entry.parent_id = parent_id;
    if (kind == ResourceKind::Session) entry.session = static_cast<ofsn_database_session_t*>(handle);
    else if (kind == ResourceKind::Repository)
      entry.repository = static_cast<ofsn_database_repository_t*>(handle);
    shutting_down_ = true;
  }

  ofsn_status_t pollPending(ofsn_database_operation_state_t* out_state) noexcept {
    if (out_state == nullptr || pending_.handle == nullptr) return OFSN_ERR_NULL_PTR;
#define OFSL_D05_POLL_CASE(kind, type, function) \
    case OperationKind::kind: return function(static_cast<type*>(pending_.handle), out_state)
    switch (pending_.kind) {
      OFSL_D05_POLL_CASE(SessionOpen, ofsn_database_session_open_operation_t,
          ofsn_database_session_open_operation_poll);
      OFSL_D05_POLL_CASE(RepositoryGet, ofsn_database_repository_get_operation_t,
          ofsn_database_repository_get_operation_poll);
      OFSL_D05_POLL_CASE(SessionBegin, ofsn_database_session_begin_operation_t,
          ofsn_database_session_begin_operation_poll);
      OFSL_D05_POLL_CASE(SessionCommit, ofsn_database_session_commit_operation_t,
          ofsn_database_session_commit_operation_poll);
      OFSL_D05_POLL_CASE(SessionRollback, ofsn_database_session_rollback_operation_t,
          ofsn_database_session_rollback_operation_poll);
      OFSL_D05_POLL_CASE(RepositoryFind, ofsn_database_repository_find_operation_t,
          ofsn_database_repository_find_operation_poll);
      OFSL_D05_POLL_CASE(RepositoryInsert, ofsn_database_repository_insert_operation_t,
          ofsn_database_repository_insert_operation_poll);
      OFSL_D05_POLL_CASE(RepositoryUpdate, ofsn_database_repository_update_operation_t,
          ofsn_database_repository_update_operation_poll);
      OFSL_D05_POLL_CASE(RepositoryRemove, ofsn_database_repository_remove_operation_t,
          ofsn_database_repository_remove_operation_poll);
      case OperationKind::None: return OFSN_ERR_NOT_INITIALIZED;
    }
#undef OFSL_D05_POLL_CASE
    return OFSN_ERR_INTERNAL;
  }

  template <typename Read>
  static ofsn_status_t readJson(std::uint64_t required, Read read,
      std::vector<std::uint8_t>* output, bool* completed, std::int32_t expected_present = -1) noexcept {
    if (required > kMaximumResponseBytes - kApplicationEnvelopeBytes)
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::vector<std::uint8_t> bytes;
    try {
      if (required != 0) {
        bytes.reserve(static_cast<std::size_t>(required) + kApplicationEnvelopeBytes);
        bytes.resize(static_cast<std::size_t>(required));
      }
    } catch (...) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
    std::uint8_t empty{};
    auto* data = required == 0 ? &empty : bytes.data();
    auto readback_length = required;
    std::int32_t readback_present = -1;
    auto status = read(data, required, &readback_length, expected_present == -1 ? nullptr : &readback_present);
    if (status == OFSN_ERR_BUFFER_TOO_SMALL) return status;
    *completed = true;
    if (status != OFSN_OK) return status;
    if (readback_length != required || (expected_present != -1 && readback_present != expected_present)) return OFSN_ERR_INTERNAL;
    if (output != nullptr && required == 0) output->clear();
    else if (output != nullptr) *output = std::move(bytes);
    return OFSN_OK;
  }

  template <typename Operation, typename Take>
  static ofsn_status_t takeJson(Operation* operation, Take take, std::vector<std::uint8_t>* output,
      bool* completed) noexcept {
    if (completed == nullptr) return OFSN_ERR_NULL_PTR;
    *completed = false;
    std::uint64_t required = 0;
    auto status = take(operation, nullptr, 0, &required);
    if (status != OFSN_OK && status != OFSN_ERR_BUFFER_TOO_SMALL) { *completed = true; return status; }
    if (status == OFSN_ERR_BUFFER_TOO_SMALL && required == 0) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto read = [operation, take](std::uint8_t* bytes, std::uint64_t capacity,
                                  std::uint64_t* length, std::int32_t*) noexcept {
      return take(operation, bytes, capacity, length);
    };
    status = readJson(required, read, output, completed);
    return status == OFSN_OK && required == 0 ? OFSN_ERR_INTERNAL : status;
  }

  template <typename Operation, typename Take>
  static ofsn_status_t takeNullableJson(Operation* operation, Take take,
      std::vector<std::uint8_t>* output, bool* completed) noexcept {
    if (completed == nullptr) return OFSN_ERR_NULL_PTR;
    *completed = false;
    std::uint64_t required = 0;
    std::int32_t present = -1;
    auto status = take(operation, nullptr, 0, &required, &present);
    if (status != OFSN_OK && status != OFSN_ERR_BUFFER_TOO_SMALL) { *completed = true; return status; }
    if (status == OFSN_ERR_BUFFER_TOO_SMALL && (present != 1 || required == 0)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto read = [operation, take](std::uint8_t* bytes, std::uint64_t capacity,
                                  std::uint64_t* length, std::int32_t* out_present) noexcept {
      return take(operation, bytes, capacity, length, out_present);
    };
    if (present == 1) {
      status = readJson(required, read, output, completed, present);
      return status == OFSN_OK && required == 0 ? OFSN_ERR_INTERNAL : status;
    }
    if (status != OFSN_OK || present != 0 || required != 0) return OFSN_ERR_INTERNAL;
    status = readJson(required, read, output, completed, present);
    if (status != OFSN_OK) return status;
    if (output != nullptr) {
      try { output->assign({'n', 'u', 'l', 'l'}); }
      catch (...) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
    }
    return OFSN_OK;
  }

  ofsn_status_t takePending(OperationResult* output) noexcept {
    if (pending_.kind == OperationKind::None || pending_.handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (pending_.terminal.taken) {
      if (output != nullptr) {
        output->resource_id = pending_.response_resource_id;
        output->has_part1 = false;
      }
      return pending_.terminal.status;
    }

    OperationResult local{};
    local.resource_id = pending_.response_resource_id;
    bool completed = true;
    ofsn_status_t status = OFSN_ERR_INTERNAL;
    switch (pending_.kind) {
      case OperationKind::SessionOpen: {
        ofsn_database_session_t* session = nullptr;
        status = ofsn_database_session_open_operation_take_session(
            static_cast<ofsn_database_session_open_operation_t*>(pending_.handle), &session);
        if (status == OFSN_OK) {
          if (session == nullptr) {
            releaseReservation(pending_.reserved_slot);
            status = OFSN_ERR_INTERNAL;
          }
          else {
            status = publishResource(pending_.reserved_slot, pending_.candidate_resource_id,
                ResourceKind::Session, 0, session);
            if (status == OFSN_OK) local.resource_id = pending_.candidate_resource_id;
            else retainUnexposedResource(pending_.reserved_slot, ResourceKind::Session, 0, session);
          }
        } else releaseReservation(pending_.reserved_slot);
        break;
      }
      case OperationKind::RepositoryGet: {
        ofsn_database_repository_t* repository = nullptr;
        status = ofsn_database_repository_get_operation_take_repository(
            static_cast<ofsn_database_repository_get_operation_t*>(pending_.handle), &repository);
        if (status == OFSN_OK) {
          if (repository == nullptr) {
            releaseReservation(pending_.reserved_slot);
            status = OFSN_ERR_INTERNAL;
          }
          else {
            status = publishResource(pending_.reserved_slot, pending_.candidate_resource_id,
                ResourceKind::Repository, pending_.parent_resource_id, repository);
            if (status == OFSN_OK) local.resource_id = pending_.candidate_resource_id;
            else retainUnexposedResource(pending_.reserved_slot, ResourceKind::Repository,
                pending_.parent_resource_id, repository);
          }
        } else releaseReservation(pending_.reserved_slot);
        break;
      }
#define OFSL_D05_TAKE_VOID_CASE(kind, type, function) \
      case OperationKind::kind: status = function(static_cast<type*>(pending_.handle)); break
      OFSL_D05_TAKE_VOID_CASE(SessionBegin, ofsn_database_session_begin_operation_t,
          ofsn_database_session_begin_operation_take);
      OFSL_D05_TAKE_VOID_CASE(SessionCommit, ofsn_database_session_commit_operation_t,
          ofsn_database_session_commit_operation_take);
      OFSL_D05_TAKE_VOID_CASE(SessionRollback, ofsn_database_session_rollback_operation_t,
          ofsn_database_session_rollback_operation_take);
#undef OFSL_D05_TAKE_VOID_CASE
      case OperationKind::RepositoryFind: {
        status = takeNullableJson(
            static_cast<ofsn_database_repository_find_operation_t*>(pending_.handle),
            ofsn_database_repository_find_operation_take_json, &local.part1, &completed);
        local.has_part1 = status == OFSN_OK;
        break;
      }
#define OFSL_D05_TAKE_JSON_CASE(kind, type, function) \
      case OperationKind::kind: \
        status = takeJson(static_cast<type*>(pending_.handle), function, &local.part1, &completed); \
        local.has_part1 = status == OFSN_OK; \
        break
      OFSL_D05_TAKE_JSON_CASE(RepositoryInsert, ofsn_database_repository_insert_operation_t,
          ofsn_database_repository_insert_operation_take_json);
      OFSL_D05_TAKE_JSON_CASE(RepositoryUpdate, ofsn_database_repository_update_operation_t,
          ofsn_database_repository_update_operation_take_json);
      OFSL_D05_TAKE_JSON_CASE(RepositoryRemove, ofsn_database_repository_remove_operation_t,
          ofsn_database_repository_remove_operation_take_json);
#undef OFSL_D05_TAKE_JSON_CASE
      case OperationKind::None:
        return OFSN_ERR_NOT_INITIALIZED;
    }

    if (!completed) return status;
    pending_.terminal.capture(status, local.part1, local.has_part1);
    pending_.response_resource_id = local.resource_id;
    if (output != nullptr) {
      output->resource_id = local.resource_id;
      output->has_part1 = local.has_part1;
      output->part1 = std::move(local.part1);
    }
    return status;
  }

  ofsn_status_t destroyPending() noexcept {
    if (pending_.kind == OperationKind::None) return OFSN_OK;
    if (pending_.handle == nullptr) return OFSN_ERR_INTERNAL;
    ofsn_status_t status = OFSN_ERR_INTERNAL;
#define OFSL_D05_DESTROY_CASE(kind, type, function) \
    case OperationKind::kind: status = function(static_cast<type*>(pending_.handle)); break
    switch (pending_.kind) {
      OFSL_D05_DESTROY_CASE(SessionOpen, ofsn_database_session_open_operation_t,
          ofsn_database_session_open_operation_destroy);
      OFSL_D05_DESTROY_CASE(RepositoryGet, ofsn_database_repository_get_operation_t,
          ofsn_database_repository_get_operation_destroy);
      OFSL_D05_DESTROY_CASE(SessionBegin, ofsn_database_session_begin_operation_t,
          ofsn_database_session_begin_operation_destroy);
      OFSL_D05_DESTROY_CASE(SessionCommit, ofsn_database_session_commit_operation_t,
          ofsn_database_session_commit_operation_destroy);
      OFSL_D05_DESTROY_CASE(SessionRollback, ofsn_database_session_rollback_operation_t,
          ofsn_database_session_rollback_operation_destroy);
      OFSL_D05_DESTROY_CASE(RepositoryFind, ofsn_database_repository_find_operation_t,
          ofsn_database_repository_find_operation_destroy);
      OFSL_D05_DESTROY_CASE(RepositoryInsert, ofsn_database_repository_insert_operation_t,
          ofsn_database_repository_insert_operation_destroy);
      OFSL_D05_DESTROY_CASE(RepositoryUpdate, ofsn_database_repository_update_operation_t,
          ofsn_database_repository_update_operation_destroy);
      OFSL_D05_DESTROY_CASE(RepositoryRemove, ofsn_database_repository_remove_operation_t,
          ofsn_database_repository_remove_operation_destroy);
      case OperationKind::None: return OFSN_OK;
    }
#undef OFSL_D05_DESTROY_CASE
    if (status == OFSN_OK) pending_ = {};
    return status;
  }

  ofsn_status_t waitAndReply(TransportWatch watch, const LogicalMessage& request,
                             LogicalMessage& response) noexcept {
    for (;;) {
      if (!watch.check(watch.user_data)) {
        shutting_down_ = true;
        return OFSN_ERR_TIMEOUT;
      }
      ofsn_database_operation_state_t state = OFSN_DATABASE_OPERATION_PENDING;
      const auto poll_status = pollPending(&state);
      if (poll_status != OFSN_OK) {
        shutting_down_ = true;
        return poll_status;
      }
      if (state == OFSN_DATABASE_OPERATION_PENDING) {
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
        continue;
      }
      if (!terminal(state)) {
        shutting_down_ = true;
        return OFSN_ERR_INTERNAL;
      }

      OperationResult result{};
      const auto operation_status = takePending(&result);
      if (!pending_.terminal.taken) {
        shutting_down_ = true;
        return operation_status;
      }
      const auto destroy_status = destroyPending();
      if (destroy_status != OFSN_OK) {
        shutting_down_ = true;
        return destroy_status;
      }
      if (shutting_down_) return OFSN_ERR_INTERNAL;
      if (result.has_part1)
        return makeJsonResponse(request, response, operation_status, result.resource_id,
            std::move(result.part1));
      return statusResponse(request, response, operation_status, result.resource_id);
    }
  }

  ofsn_status_t statusResponse(const LogicalMessage& request, LogicalMessage& response,
                               ofsn_status_t status, std::uint64_t resource_id) noexcept {
    return make_database_response(request, response, status, resource_id, nullptr, 0, nullptr, 0, shutting_down_);
  }

  ofsn_status_t makeJsonResponse(const LogicalMessage& request, LogicalMessage& response,
                                 ofsn_status_t status, std::uint64_t resource_id,
                                 std::vector<std::uint8_t>&& json) noexcept {
    return make_database_json_response(request, response, status, resource_id, std::move(json), shutting_down_);
  }

  ofsn_status_t makeResponse(const LogicalMessage& request, LogicalMessage& response,
                             ofsn_status_t status, std::uint64_t resource_id,
                             const std::uint8_t* part1, std::size_t part1_length,
                             const std::uint8_t* part2, std::size_t part2_length) noexcept {
    return make_database_response(request, response, status, resource_id, part1, part1_length,
        part2, part2_length, shutting_down_);
  }

  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> authority_{};
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> owner_{};
  std::string logical_database_id_;
  std::string database_uri_;
  std::array<ofsn_context_t*, 4> contexts_{};
  std::array<ResourceEntry, kMaximumSessionOperations> resources_{};
  std::array<std::uint64_t, kMaximumSessionOperations> operation_ids_{};
  std::array<std::uint64_t, kMaximumSessionOperations> issued_resource_ids_{};
  std::size_t operation_id_count_ = 0;
  std::size_t issued_resource_id_count_ = 0;
  PendingOperation pending_{};
  bool initialized_ = false;
  bool shutting_down_ = false;
  bool shutdown_complete_ = false;
};

}  // namespace ofsl::host::linux_d05

#endif  // defined(__linux__)
