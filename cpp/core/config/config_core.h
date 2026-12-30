// @aiep ofsl-config-plan-0001-module-implementation#feature/config-core
#ifndef OPENFSN_OFSL_CPP_CORE_CONFIG_CONFIG_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CONFIG_CONFIG_CORE_H_

// Config Core 只保存已完整校验的值快照，不执行文件 I/O 或权限判断。

#include "ofsn_config.h"
#include "../ofstd/ofstd_canonical_json_value.h"

#include <chrono>
#include <cstdint>
#include <string>

namespace ofsl::config {

struct ConfigLookup final {
  bool found = false;
  ofsl::ofstd::CanonicalJsonValue value;
  std::string source;
};

ofsn_status_t create(ofsn_config_t** out_handle) noexcept;
ofsn_status_t replace(std::chrono::steady_clock::time_point entry_time,
                      ofsn_config_t* config,
                      const ofsl::ofstd::CanonicalJsonValue& request,
                      std::uint64_t request_length) noexcept;
ofsn_status_t has(ofsn_config_t* config, const char* path,
                  std::uint64_t path_length, std::int32_t* out_value) noexcept;
ofsn_status_t find(ofsn_config_t* config, const char* path,
                   std::uint64_t path_length, std::uint8_t* out_buffer,
                   std::uint64_t out_capacity, std::uint64_t* out_length) noexcept;
ofsn_status_t get(ofsn_config_t* config, const char* path,
                  std::uint64_t path_length, std::uint8_t* out_buffer,
                  std::uint64_t out_capacity, std::uint64_t* out_length) noexcept;
ofsn_status_t getString(ofsn_config_t* config, const char* path,
                        std::uint64_t path_length, std::uint8_t* out_buffer,
                        std::uint64_t out_capacity, std::uint64_t* out_length) noexcept;
ofsn_status_t getBoolean(ofsn_config_t* config, const char* path,
                         std::uint64_t path_length, std::int32_t* out_value) noexcept;
ofsn_status_t getNumber(ofsn_config_t* config, const char* path,
                        std::uint64_t path_length, double* out_value) noexcept;
ofsn_status_t findPointer(ofsn_config_t* config, const char* pointer,
                          std::uint64_t pointer_length, std::uint8_t* out_buffer,
                          std::uint64_t out_capacity, std::uint64_t* out_length) noexcept;
ofsn_status_t getPointer(ofsn_config_t* config, const char* pointer,
                         std::uint64_t pointer_length, std::uint8_t* out_buffer,
                         std::uint64_t out_capacity, std::uint64_t* out_length) noexcept;
ofsn_status_t dispose(ofsn_config_t* config) noexcept;

}  // namespace ofsl::config

#include "../ofstd/ofstd_storage.h"

namespace ofsl::config {

// 分层配置源格式类型（与 RFC-0060 / config.ofsl.ts 对齐）。
enum class ConfigSourceKind : std::int32_t {
  JSON = 1,
  KEY_VALUE_ENV = 2,
  FLAT_PROPERTIES = 3,
};

// 配置值来源溯源信息。
struct ConfigValueOrigin final {
  bool found = false;
  ofsl::ofstd::TextStorage sourceName;
  ConfigSourceKind kind = ConfigSourceKind::JSON;
  std::int32_t priority = 0;
};

ofsn_status_t replaceLayered(std::chrono::steady_clock::time_point entry_time,
                             ofsn_config_t* config,
                             const ofsl::ofstd::CanonicalJsonValue& request,
                             std::uint64_t request_length) noexcept;
ofsn_status_t getValueSource(ofsn_config_t* config, const char* pointer,
                             std::uint64_t pointer_length, std::uint8_t* out_buffer,
                             std::uint64_t out_capacity, std::uint64_t* out_length) noexcept;

}  // namespace ofsl::config

#endif
