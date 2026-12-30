# WHY：CMake 与 `cmake -P` 都从同一产品配置读取版本，避免保留旧版 VERSION 来源。
if(NOT DEFINED OFSL_ROOT OR OFSL_ROOT STREQUAL "")
    get_filename_component(OFSL_ROOT "${CMAKE_CURRENT_LIST_DIR}/.." ABSOLUTE)
endif()

set(_ofsl_package_config "${OFSL_ROOT}/openfsn.package.json")
if(NOT EXISTS "${_ofsl_package_config}")
    message(FATAL_ERROR "OFSL 产品配置缺失：${_ofsl_package_config}")
endif()

file(READ "${_ofsl_package_config}" _ofsl_package_config_json)
string(JSON _ofsl_json_type ERROR_VARIABLE _ofsl_json_error TYPE "${_ofsl_package_config_json}")
if(NOT _ofsl_json_error STREQUAL "NOTFOUND" OR NOT _ofsl_json_type STREQUAL "OBJECT")
    message(FATAL_ERROR "OFSL 产品配置不是有效 JSON object：${_ofsl_package_config}（${_ofsl_json_error}）")
endif()

string(JSON _ofsl_version_type ERROR_VARIABLE _ofsl_version_type_error TYPE "${_ofsl_package_config_json}" version)
string(JSON OFSL_VERSION ERROR_VARIABLE _ofsl_version_error GET "${_ofsl_package_config_json}" version)
if(NOT _ofsl_version_type_error STREQUAL "NOTFOUND"
    OR NOT _ofsl_version_error STREQUAL "NOTFOUND"
    OR NOT _ofsl_version_type STREQUAL "STRING")
    message(FATAL_ERROR "OFSL 产品配置缺少字符串 version 字段：${_ofsl_package_config}（${_ofsl_version_error}）")
endif()

set(_ofsl_semver_numeric "(0|[1-9][0-9]*)")
set(_ofsl_semver_pre_identifier "(0|[1-9][0-9]*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)")
set(_ofsl_semver_pre "-${_ofsl_semver_pre_identifier}(\\.${_ofsl_semver_pre_identifier})*")
set(_ofsl_semver_build "\\+[0-9A-Za-z-]+(\\.[0-9A-Za-z-]+)*")
if(NOT OFSL_VERSION MATCHES "^${_ofsl_semver_numeric}\\.${_ofsl_semver_numeric}\\.${_ofsl_semver_numeric}(${_ofsl_semver_pre})?(${_ofsl_semver_build})?$")
    message(FATAL_ERROR "OFSL 产品配置 version 不是有效 SemVer：${_ofsl_package_config}")
endif()

message(STATUS "OFSL 产品版本：${OFSL_VERSION}")
