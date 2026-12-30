#pragma once

#include "ofsn_network_server.h"

#include <filesystem>
#include <iostream>

namespace {

void verifyContextLeaseInvalidation() {
  auto* context = makeContext("[\"network.server.listen\"]");
  const ofsl::runtime::ContextLease lease(context);
  const auto identity = lease.cacheIdentity();
  const pal::NetworkProviderResolver resolver({{pal::NetworkProviderMode::Native, true}});
  const auto decision = resolver.resolve(pal::NetworkUnitId::Server, pal::NetworkPlatform::Native,
      pal::NetworkProviderMode::Native, {{"network.server.listen"}, {}, pal::NetworkPlacement::Local});
  const pal::NetworkProviderFactory factory;
  auto provider = factory.create(pal::NetworkUnitId::Server, lease, decision);
  if (!identity || !ofsl::runtime::contextCacheIdentityAlive(identity)) {
    ofsn_context_destroy(context);
    throw std::runtime_error("Context 租约缺少所属 cache identity");
  }
  if (ofsn_context_destroy(context) != OFSN_OK) throw std::runtime_error("租约 Context 销毁失败");
  std::int32_t allowed = 17;
  if (lease.hasPermission("network.server.listen", &allowed) != OFSN_ERR_PERMISSION_DENIED
      || allowed != 17 || ofsl::runtime::contextCacheIdentityAlive(identity)) {
    throw std::runtime_error("Context 租约复制了权限或丢失销毁失活");
  }
  expectStatus([&] { (void)factory.create(pal::NetworkUnitId::Server, lease, decision); },
      OFSN_ERR_PERMISSION_DENIED, "销毁后 Provider 租约授权");
  provider->dispose();
  std::cout << "CONTEXT_LEASE_INVALIDATION_GREEN\n" << std::flush;
}

}  // namespace

#if defined(_WIN32)
#include <windows.h>

namespace {

class PublicContextOwnerModule final {
public:
  explicit PublicContextOwnerModule(const char* executable) {
    const auto path = std::filesystem::absolute(executable).parent_path()
        / "ofsl_network_server.dll";
    module_ = LoadLibraryW(path.c_str());
    if (!module_) throw std::runtime_error("公开 Context 所属模块加载失败");
  }
  ~PublicContextOwnerModule() { FreeLibrary(module_); }
  PublicContextOwnerModule(const PublicContextOwnerModule&) = delete;
  PublicContextOwnerModule& operator=(const PublicContextOwnerModule&) = delete;

  template <typename Function>
  Function symbol(const char* name) const {
    const auto result = GetProcAddress(module_, name);
    if (!result) throw std::runtime_error(std::string("公开模块缺少符号：") + name);
    return reinterpret_cast<Function>(result);
  }

private:
  HMODULE module_ = nullptr;
};

void verifyPublicContextProviderOwner(const char* executable) {
  verifyContextLeaseInvalidation();
  PublicContextOwnerModule module(executable);
  const auto create = module.symbol<decltype(&ofsn_context_create_from_json)>("ofsn_context_create_from_json");
  const auto destroy = module.symbol<decltype(&ofsn_context_destroy)>("ofsn_context_destroy");
  const auto setResolver = module.symbol<decltype(&ofsn_context_set_tls_material_resolver)>("ofsn_context_set_tls_material_resolver");
  const auto permission = module.symbol<decltype(&ofsn_context_has_permission)>("ofsn_context_has_permission");
  const auto listen = module.symbol<decltype(&ofsn_server_listen)>("ofsn_server_listen");
  const auto poll = module.symbol<decltype(&ofsn_server_listen_operation_poll)>("ofsn_server_listen_operation_poll");
  const auto take = module.symbol<decltype(&ofsn_server_listen_operation_take_listener)>("ofsn_server_listen_operation_take_listener");
  const auto dispose = module.symbol<decltype(&ofsn_server_listen_operation_destroy)>("ofsn_server_listen_operation_destroy");
  const auto make = [&](std::string_view grants) {
    ofsn_context_t* context = nullptr;
    if (create(reinterpret_cast<const std::uint8_t*>(grants.data()), grants.size(), &context) != OFSN_OK || !context) {
      throw std::runtime_error("公开模块创建 Context 失败");
    }
    return context;
  };
  TestTLSMaterialResolver resolver;
  auto* allowed = make("[\"network.server.listen\"]");
  auto* denied = make("[]");
  struct ContextGuard final {
    decltype(destroy) release;
    ofsn_context_t* allowed;
    ofsn_context_t* denied;
    ~ContextGuard() { if (allowed) release(allowed); if (denied) release(denied); }
  } contexts{destroy, allowed, denied};
  for (auto* context : {allowed, denied}) {
    if (setResolver(context, resolveTestTLSMaterial, releaseTestTLSMaterial, &resolver) != OFSN_OK) {
      throw std::runtime_error("公开模块 TLS resolver 注册失败");
    }
  }
  constexpr std::string_view options = R"({"endpoint":{"address":{"family":1,"scopeId":null,"value":"127.0.0.1"},"port":0},"limits":null,"placement":1,"protocol":2,"provider":2,"tls":{"certificateRef":"fixture-invalid","mode":2,"privateKeyRef":"fixture-key"}})";
  const auto expectFailure = [&](ofsn_context_t* context, ofsn_status_t expected) {
    ofsn_server_listen_operation_t* operation = nullptr;
    auto status = listen(context, reinterpret_cast<const std::uint8_t*>(options.data()), options.size(), &operation);
    if (status == OFSN_OK && operation) {
      struct OperationGuard final {
        decltype(dispose) release;
        ofsn_server_listen_operation_t* operation;
        ~OperationGuard() { release(operation); }
      } guard{dispose, operation};
      ofsn_network_server_operation_state_t state = OFSN_NETWORK_SERVER_OPERATION_PENDING;
      const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
      do {
        status = poll(operation, &state);
        if (status != OFSN_OK || state != OFSN_NETWORK_SERVER_OPERATION_PENDING) break;
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
      } while (std::chrono::steady_clock::now() < deadline);
      if (status != OFSN_OK || state != OFSN_NETWORK_SERVER_OPERATION_FAILED) {
        throw std::runtime_error("公开 DLL listen 未进入预期失败状态");
      }
      ofsn_server_listener_t* listener = reinterpret_cast<ofsn_server_listener_t*>(1);
      status = take(operation, &listener);
      if (listener != reinterpret_cast<ofsn_server_listener_t*>(1)) {
        throw std::runtime_error("公开 DLL 失败 take 改坏输出");
      }
    } else if (operation != nullptr) {
      throw std::runtime_error("公开 DLL 拒绝 listen 后产生 operation");
    }
    if (status != expected) {
      throw std::runtime_error("公开 DLL Context→Provider 返回错误状态 " + std::to_string(status)
          + "，预期 " + std::to_string(expected));
    }
  };
  expectFailure(denied, OFSN_ERR_PERMISSION_DENIED);
  if (resolver.resolveCount != 0U) throw std::runtime_error("无权限 Context 触达 TLS resolver");
  expectFailure(allowed, OFSN_ERR_INVALID_ARG);
  if (resolver.resolveCount != 1U || resolver.successfulResolveCount != 1U || resolver.releaseCount != 1U) {
    throw std::runtime_error("公开 DLL TLS resolver/release 未配对执行一次");
  }
  if (destroy(allowed) != OFSN_OK) throw std::runtime_error("公开 DLL Context 销毁失败");
  contexts.allowed = nullptr;
  std::int32_t outAllowed = 17;
  constexpr std::string_view scope = "network.server.listen";
  if (permission(allowed, scope.data(), scope.size(), &outAllowed) != OFSN_ERR_PERMISSION_DENIED || outAllowed != 17) {
    throw std::runtime_error("销毁 Context 未失活或改坏权限输出");
  }
  expectFailure(allowed, OFSN_ERR_PERMISSION_DENIED);
  if (resolver.resolveCount != 1U || resolver.releaseCount != 1U) {
    throw std::runtime_error("销毁 Context 再次触达 TLS resolver");
  }
  std::cout << "PUBLIC_CONTEXT_PROVIDER_OWNER_GREEN\n" << std::flush;
}

}  // namespace
#else
void verifyPublicContextProviderOwner(const char*) {
  verifyContextLeaseInvalidation();
  std::cout << "PUBLIC_CONTEXT_PROVIDER_OWNER_WINDOWS_ONLY_SKIP\n" << std::flush;
}
#endif
