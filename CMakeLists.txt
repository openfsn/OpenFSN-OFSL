cmake_minimum_required(VERSION 3.24)

include("${CMAKE_CURRENT_LIST_DIR}/cmake/ofsl-build-paths.cmake")

option(OFSL_TARGET_WASM "Build the Emscripten/WASM target graph." OFF)
option(OFSL_DATABASE_ENABLE_MARIADB "Enable LGPL-2.1 dynamic MariaDB Connector/C + SOCI soci_mysql backend for trusted Native server builds." OFF)
option(OFSL_ENABLE_BOTAN "Enable vendored Botan required by crypto_* modules and storage." ON)
option(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION "Require pinned Native Network Provider vendor targets instead of legacy host I/O." OFF)
option(OFSL_NATIVE_DELIVERY_SHARED_ONLY "Build shared-only delivery without attaching static runtime policy catalog." OFF)
set(OFSL_ROOT "${CMAKE_CURRENT_LIST_DIR}")
set(OFSL_OUTPUT_BASE_ROOT "${OFSL_ROOT}" CACHE PATH "OFSL output base root")
set(OFSL_CANDIDATE_ID "" CACHE STRING "Existing OFSL release candidate identity")
include("${OFSL_ROOT}/cmake/ofsl-version.cmake")
string(JSON _ofsl_default_mode_type ERROR_VARIABLE _ofsl_default_mode_type_error TYPE "${_ofsl_package_config_json}" build mode)
string(JSON _ofsl_default_mode ERROR_VARIABLE _ofsl_default_mode_error GET "${_ofsl_package_config_json}" build mode)
if(NOT _ofsl_default_mode_type_error STREQUAL "NOTFOUND"
    OR NOT _ofsl_default_mode_error STREQUAL "NOTFOUND"
    OR NOT _ofsl_default_mode_type STREQUAL "STRING"
    OR (NOT _ofsl_default_mode STREQUAL "development" AND NOT _ofsl_default_mode STREQUAL "release"))
    message(FATAL_ERROR "OFSL 产品配置 build.mode 必须是 development 或 release")
endif()
if(NOT DEFINED OFSL_OUTPUT_MODE)
    set(OFSL_OUTPUT_MODE "${_ofsl_default_mode}" CACHE STRING "OFSL output mode")
elseif(DEFINED _OFSL_OUTPUT_MODE_DEFAULT AND OFSL_OUTPUT_MODE STREQUAL "${_OFSL_OUTPUT_MODE_DEFAULT}")
    set(OFSL_OUTPUT_MODE "${_ofsl_default_mode}" CACHE STRING "OFSL output mode" FORCE)
endif()
set(_OFSL_OUTPUT_MODE_DEFAULT "${_ofsl_default_mode}" CACHE INTERNAL "OFSL product output mode default" FORCE)
set_property(CACHE OFSL_OUTPUT_MODE PROPERTY STRINGS development release)
if(NOT IS_ABSOLUTE "${OFSL_OUTPUT_BASE_ROOT}")
    message(FATAL_ERROR "OFSL_OUTPUT_BASE_ROOT 必须是绝对路径")
endif()
if(NOT OFSL_OUTPUT_MODE STREQUAL "development" AND NOT OFSL_OUTPUT_MODE STREQUAL "release")
    message(FATAL_ERROR "OFSL_OUTPUT_MODE 只能是 development 或 release")
endif()

set(OFSL_NATIVE_CONFIGURATION_KEY "" CACHE STRING "OFSL Native build configuration identity")
set(OFSL_OUTPUT_TARGET "" CACHE STRING "OFSL delivery target")
find_program(_ofsl_layout_node NAMES node node.exe REQUIRED)
set(_ofsl_layout_args --source-root "${OFSL_ROOT}" --output-root "${OFSL_OUTPUT_BASE_ROOT}" --mode "${OFSL_OUTPUT_MODE}")
if(NOT OFSL_CANDIDATE_ID STREQUAL "")
    list(APPEND _ofsl_layout_args --candidate-id "${OFSL_CANDIDATE_ID}")
endif()
if(NOT OFSL_OUTPUT_TARGET STREQUAL "")
    list(APPEND _ofsl_layout_args --output-target "${OFSL_OUTPUT_TARGET}")
endif()
if(OFSL_TARGET_WASM)
    list(APPEND _ofsl_layout_args --wasm)
endif()
if(NOT OFSL_NATIVE_CONFIGURATION_KEY STREQUAL "")
    list(APPEND _ofsl_layout_args --configuration-key "${OFSL_NATIVE_CONFIGURATION_KEY}")
endif()
execute_process(COMMAND "${_ofsl_layout_node}" "${OFSL_ROOT}/scripts/cmake/resolve-output-layout.mjs" ${_ofsl_layout_args}
    RESULT_VARIABLE _ofsl_layout_result OUTPUT_VARIABLE _ofsl_layout_json ERROR_VARIABLE _ofsl_layout_error)
if(NOT _ofsl_layout_result EQUAL 0)
    message(FATAL_ERROR "OFSL 输出布局解析失败：${_ofsl_layout_error}")
endif()
string(JSON OFSL_OUTPUT_TARGET GET "${_ofsl_layout_json}" outputTarget)
string(JSON _ofsl_run_root GET "${_ofsl_layout_json}" runRoot)
string(JSON _ofsl_generated_output_default GET "${_ofsl_layout_json}" generated)
string(JSON _ofsl_native_output_default GET "${_ofsl_layout_json}" native)
set(OFSL_OUTPUT_TARGET "${OFSL_OUTPUT_TARGET}" CACHE STRING "OFSL delivery target" FORCE)
if(NOT DEFINED OFSL_GENERATED_OUTPUT_ROOT)
    set(OFSL_GENERATED_OUTPUT_ROOT "${_ofsl_generated_output_default}" CACHE PATH "OFSL Generator output root")
endif()
if(NOT DEFINED OFSL_NATIVE_OUTPUT_ROOT)
    set(OFSL_NATIVE_OUTPUT_ROOT "${_ofsl_native_output_default}" CACHE PATH "OFSL native library output root")
endif()
cmake_path(NORMAL_PATH _ofsl_generated_output_default OUTPUT_VARIABLE _ofsl_generated_output_default_normalized)
cmake_path(NORMAL_PATH OFSL_GENERATED_OUTPUT_ROOT OUTPUT_VARIABLE _ofsl_generated_output_normalized)
cmake_path(NORMAL_PATH _ofsl_native_output_default OUTPUT_VARIABLE _ofsl_native_output_default_normalized)
cmake_path(NORMAL_PATH OFSL_NATIVE_OUTPUT_ROOT OUTPUT_VARIABLE _ofsl_native_output_normalized)
if(WIN32)
    string(TOLOWER "${_ofsl_generated_output_default_normalized}" _ofsl_generated_output_default_normalized)
    string(TOLOWER "${_ofsl_generated_output_normalized}" _ofsl_generated_output_normalized)
    string(TOLOWER "${_ofsl_native_output_default_normalized}" _ofsl_native_output_default_normalized)
    string(TOLOWER "${_ofsl_native_output_normalized}" _ofsl_native_output_normalized)
endif()
if(NOT "${_ofsl_generated_output_normalized}" STREQUAL "${_ofsl_generated_output_default_normalized}")
    message(FATAL_ERROR "OFSL_GENERATED_OUTPUT_ROOT 必须等于产品配置派生根：${_ofsl_generated_output_default}")
endif()
if(NOT "${_ofsl_native_output_normalized}" STREQUAL "${_ofsl_native_output_default_normalized}")
    message(FATAL_ERROR "OFSL_NATIVE_OUTPUT_ROOT 必须等于产品配置派生根：${_ofsl_native_output_default}")
endif()
set(_OFSL_GENERATED_OUTPUT_ROOT_DEFAULT "${_ofsl_generated_output_default}" CACHE INTERNAL "OFSL generated output default" FORCE)
set(_OFSL_NATIVE_OUTPUT_ROOT_DEFAULT "${_ofsl_native_output_default}" CACHE INTERNAL "OFSL native output default" FORCE)
message(STATUS "OFSL 输出布局：mode=${OFSL_OUTPUT_MODE} runRoot=${_ofsl_run_root}")
set(OFSL_NETWORK_PROVIDER_VENDOR_ROOT "${OFSL_ROOT}/third_party" CACHE PATH "Root that contains pinned Native Network Provider vendor trees")
set(OFSL_MODULE "crypto_primitives" CACHE STRING "OFSL module name (must match modules.json key)")
set(OFSL_SDK_SURFACE "" CACHE STRING "Canonical SDK surface name from modules.json; empty resolves the requested module registry entry")
set(OFSL_MODULES "" CACHE STRING "Semicolon-separated OFSL module composition")
set(OFSL_SDK_SURFACES "" CACHE STRING "Semicolon-separated SDK surfaces aligned with OFSL_MODULES")

if(OFSL_MODULES)
    set(_ofsl_requested_modules ${OFSL_MODULES})
else()
    set(_ofsl_requested_modules ${OFSL_MODULE})
endif()

if(NOT OFSL_TARGET_WASM)
    find_program(_ofsl_plan_node NAMES node node.exe REQUIRED)
    string(REPLACE ";" "," _ofsl_plan_selection "${_ofsl_requested_modules}")
    execute_process(COMMAND "${_ofsl_plan_node}" "${OFSL_ROOT}/scripts/native/native-library-plan.mjs" "${_ofsl_plan_selection}" "${OFSL_ROOT}"
        "${CMAKE_GENERATOR}" "${CMAKE_GENERATOR_INSTANCE}" "${CMAKE_CXX_COMPILER}" "${CMAKE_BUILD_TYPE}" "${CMAKE_TOOLCHAIN_FILE}"
        RESULT_VARIABLE _ofsl_plan_result OUTPUT_VARIABLE _ofsl_native_plan ERROR_VARIABLE _ofsl_plan_error ENCODING UTF-8)
    if(NOT _ofsl_plan_result EQUAL 0)
        message(FATAL_ERROR "Native 库完整预检失败：${_ofsl_plan_error}")
    endif()
    cmake_language(EVAL CODE "${_ofsl_native_plan}")
    set(_ofsl_requested_modules ${OFSL_MODULES})
    file(READ "${OFSL_ROOT}/ofsl/registry/modules.json" _ofsl_native_registry)
    set(OFSL_SDK_SURFACES "")
    foreach(_unit IN LISTS OFSL_MODULES)
        string(JSON _surface GET "${_ofsl_native_registry}" modules "${_unit}" sdkSurface)
        list(APPEND OFSL_SDK_SURFACES "${_surface}")
    endforeach()
endif()

set(_ofsl_requires_botan FALSE)
set(_ofsl_network_native_provider_modules "")
foreach(_ofsl_requested_module IN LISTS _ofsl_requested_modules)
    if("${_ofsl_requested_module}" MATCHES "^crypto_(primitives|symmetric|asymmetric|stream|gm|pqc|x509|otp|jose)$"
        OR "${_ofsl_requested_module}" STREQUAL "storage"
        OR "${_ofsl_requested_module}" STREQUAL "device_identity"
        OR "${_ofsl_requested_module}" STREQUAL "device_biometrics"
        OR "${_ofsl_requested_module}" STREQUAL "hardware_keystore")
        set(_ofsl_requires_botan TRUE)
    endif()
    if(NOT OFSL_TARGET_WASM AND "${_ofsl_requested_module}" MATCHES "^network_")
        if("${_ofsl_requested_module}" STREQUAL "network_capability"
            OR "${_ofsl_requested_module}" STREQUAL "network_dns"
            OR "${_ofsl_requested_module}" STREQUAL "network_tcp"
            OR "${_ofsl_requested_module}" STREQUAL "network_udp"
            OR "${_ofsl_requested_module}" STREQUAL "network_http"
            OR "${_ofsl_requested_module}" STREQUAL "network_websocket"
            OR "${_ofsl_requested_module}" STREQUAL "network_server"
            OR "${_ofsl_requested_module}" STREQUAL "network_quic"
            OR "${_ofsl_requested_module}" STREQUAL "network_cidr"
            OR "${_ofsl_requested_module}" STREQUAL "network_tls")
            list(APPEND _ofsl_network_native_provider_modules "${_ofsl_requested_module}")
        else()
            message(FATAL_ERROR "OFSL Native Network Provider does not support unit: ${_ofsl_requested_module}")
        endif()
        if(NOT OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION)
            # WHY：拒绝旧 Network 路径时不应先触发 Visual Studio 编译器探测。
            message(FATAL_ERROR
                "OFSL Native Network module ${_ofsl_requested_module} requires "
                "-DOFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION=ON; legacy socket fallback is disabled")
        endif()
    endif()
endforeach()
list(REMOVE_DUPLICATES _ofsl_network_native_provider_modules)

if(_ofsl_requires_botan AND NOT OFSL_ENABLE_BOTAN)
    message(FATAL_ERROR "OFSL module(s) require vendored Botan (-DOFSL_ENABLE_BOTAN=ON)")
endif()
if(OFSL_TARGET_WASM)
    if(OFSL_DATABASE_ENABLE_MARIADB)
        message(FATAL_ERROR "OFSL_DATABASE_ENABLE_MARIADB is Native-server-only and must not be enabled for WASM")
    endif()
    if(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION)
        message(FATAL_ERROR "OFSL Native Network Provider migration is Native-only and must not be enabled for WASM")
    endif()
endif()

project(OpenFSN_OFSL LANGUAGES C CXX)

if(MSVC AND NOT DEFINED CMAKE_MSVC_RUNTIME_LIBRARY)
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

# 统一开启 PIC：POSIX 下把静态归档链接进共享库时必须 -fPIC，
# 否则 x86_64 报 “relocation R_X86_64_PC32 ... can not be used when making a shared object”。
# 在 MSVC/Windows 上该属性为 no-op，不影响既有 native 产物（双轨同源仍由同一份 Core 编译）。
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

set(_ofsl_configure_botan FALSE)
if(OFSL_ENABLE_BOTAN AND _ofsl_requires_botan)
    set(_ofsl_configure_botan TRUE)
endif()
if(_ofsl_configure_botan)
    # Botan 上游生成物进入当前版本化 dist 槽，并按 CMake 配置身份隔离，避免工具链/配置互相覆盖。
    set(_ofsl_botan_cache_identity_input
        "${CMAKE_CURRENT_BINARY_DIR}|${CMAKE_GENERATOR}|${CMAKE_CXX_COMPILER}|${CMAKE_CXX_COMPILER_ID}|${CMAKE_CXX_COMPILER_VERSION}|${CMAKE_BUILD_TYPE}|${CMAKE_CONFIGURATION_TYPES}|${CMAKE_TOOLCHAIN_FILE}|${CMAKE_SYSTEM_NAME}|${CMAKE_SYSTEM_PROCESSOR}|${CMAKE_CXX_COMPILER_TARGET}|${CMAKE_MSVC_RUNTIME_LIBRARY}|${OFSL_NATIVE_CONFIGURATION_KEY}|${OFSL_TARGET_WASM}"
    )
    if(WIN32)
        # Windows 路径不区分大小写；POSIX 路径区分大小写，不能在哈希前折叠大小写。
        string(TOLOWER "${_ofsl_botan_cache_identity_input}" _ofsl_botan_cache_identity_input)
    endif()
    string(SHA256 _ofsl_botan_cache_identity "${_ofsl_botan_cache_identity_input}")
    string(SUBSTRING "${_ofsl_botan_cache_identity}" 0 16 _ofsl_botan_cache_identity)
    set(OFSL_BOTAN_OUTPUT_BASE_DIR "${_ofsl_run_root}/build/${_ofsl_botan_cache_identity}")
endif()
set(OFSL_CONFIGURE_BOTAN "${_ofsl_configure_botan}")
add_subdirectory(
    "${OFSL_ROOT}/third_party"
    "${CMAKE_CURRENT_BINARY_DIR}/third_party"
)
if((EMSCRIPTEN OR OFSL_TARGET_WASM) AND TARGET ofsl_botan)
    get_target_property(_ofsl_botan_imported ofsl_botan IMPORTED)
    if(NOT _ofsl_botan_imported)
        if(NOT DEFINED OFSL_WASM_COMPILE_OPTIONS)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        target_compile_options(ofsl_botan PRIVATE ${OFSL_WASM_COMPILE_OPTIONS})
    endif()
endif()

include("${OFSL_ROOT}/cmake/ofsl-module.cmake")
include("${OFSL_ROOT}/cmake/ofsl-policy-catalog.cmake")
include("${OFSL_ROOT}/cmake/ofsl-libunicode.cmake")
include("${OFSL_ROOT}/cmake/ofsl-libregexp.cmake")
include("${OFSL_ROOT}/cmake/ofsl-zlib.cmake")
include("${OFSL_ROOT}/cmake/ofsl-bzip2.cmake")
include("${OFSL_ROOT}/cmake/ofsl-lzma.cmake")
include("${OFSL_ROOT}/cmake/ofsl-brotli.cmake")
include("${OFSL_ROOT}/cmake/ofsl-zstd.cmake")
include("${OFSL_ROOT}/cmake/ofsl-lexbor-encoding.cmake")
include("${OFSL_ROOT}/cmake/ofsl-musl-libm.cmake")
include("${OFSL_ROOT}/cmake/ofsl-cctz.cmake")
include("${OFSL_ROOT}/cmake/ofsl-fmt.cmake")
include("${OFSL_ROOT}/cmake/ofsl-html-sanitizer.cmake")

ofsl_native_runtime_requires_libuv(_ofsl_runtime_requires_libuv ${_ofsl_requested_modules})
if(_ofsl_runtime_requires_libuv AND NOT EMSCRIPTEN AND NOT OFSL_TARGET_WASM)
    include("${OFSL_ROOT}/cmake/ofsl-libuv.cmake")
    ofsl_define_private_libuv()
endif()

ofsl_native_runtime_target(_ofsl_runtime_target)
set(_ofsl_runtime_sources
    cpp/runtime/ofsn_authority.cpp
    cpp/runtime/ofsn_policy.cpp
    cpp/runtime/ofsn_policy_database.cpp
    cpp/runtime/ofsn_policy_catalog.cpp
    cpp/runtime/ofsn_policy_json.cpp
    cpp/runtime/ofsn_policy_model.cpp
    cpp/runtime/ofsn_platform_policy.cpp
    cpp/runtime/ofsn_policy_host.cpp
    cpp/pal/filesystem/filesystem_provider.cpp
    cpp/pal/filesystem/filesystem_provider_linux.cpp
    cpp/pal/filesystem/filesystem_provider_macos.cpp
    cpp/pal/filesystem/filesystem_provider_windows.cpp
    cpp/pal/filesystem/filesystem_provider_wasm.cpp
    cpp/runtime/ofsn_authority_tokens.cpp
    cpp/runtime/ofsn_authority_operations.cpp
    cpp/runtime/ofsn_authority_database.cpp
    cpp/runtime/ofsn_context.cpp
    cpp/runtime/ofsn_runtime.cpp
)
if(EXISTS "${OFSL_ROOT}/cpp/runtime/ofsn_debug.cpp")
    # 由 P1-L0-Runtime 提供的统一调试控制台与单调计时 Runtime 实现（存在时纳入 ofsl_runtime）。
    list(APPEND _ofsl_runtime_sources cpp/runtime/ofsn_debug.cpp)
endif()
if(_ofsl_runtime_requires_libuv AND (EMSCRIPTEN OR OFSL_TARGET_WASM))
    list(PREPEND _ofsl_runtime_sources cpp/runtime/ofsn_async_executor.cpp)
endif()
set_property(SOURCE ${_ofsl_runtime_sources} APPEND PROPERTY OBJECT_DEPENDS
    "${OFSL_ROOT}/cpp/runtime/ofsn_l0_security.hpp"
    "${OFSL_ROOT}/cpp/runtime/ofsn_internal_sha256.hpp"
    "${OFSL_ROOT}/cpp/runtime/ofsn_security_limits.h"
)
add_library(${_ofsl_runtime_target} STATIC ${_ofsl_runtime_sources})
target_compile_definitions(${_ofsl_runtime_target} PRIVATE OFSN_POLICY_CATALOG_SEPARATE=1)
if(NOT OFSL_TARGET_WASM)
    set(_ofsl_attach_static_runtime_catalog TRUE)
    if(OFSL_NATIVE_DELIVERY_SHARED_ONLY AND OFSL_NATIVE_LIBRARY_IDS)
        set(_ofsl_attach_static_runtime_catalog FALSE)
        foreach(_library IN LISTS OFSL_NATIVE_LIBRARY_IDS)
            if(NOT "${OFSL_NATIVE_${_library}_LINKAGE}" STREQUAL "shared")
                message(FATAL_ERROR "OFSL_NATIVE_DELIVERY_SHARED_ONLY 仅允许全部库为 shared：${_library}")
            endif()
        endforeach()
    endif()
    if(_ofsl_attach_static_runtime_catalog)
        ofsl_attach_policy_catalog(${_ofsl_runtime_target} runtime ${_ofsl_requested_modules})
    else()
        # 纯 shared 交付树无任何静态库闭包的读取方，避免向共享生成目录写入/冲突 native-runtime.json。
        target_compile_definitions(${_ofsl_runtime_target} PRIVATE OFSN_POLICY_CATALOG_UNSUPPORTED=1)
    endif()
endif()
target_compile_features(ofsl_runtime PUBLIC cxx_std_20)
if(MSVC)
    target_compile_options(ofsl_runtime PRIVATE /utf-8 /EHsc)
endif()
ofsl_apply_msvc_reproducible(ofsl_runtime)
ofsl_apply_hardening_options(ofsl_runtime)
if(NOT OFSL_TARGET_WASM)
    ofsl_set_output_dirs(ofsl_runtime "${OFSL_NATIVE_OUTPUT_ROOT}/runtime")
endif()
target_include_directories(ofsl_runtime
    PUBLIC
        "${OFSL_ROOT}/cpp/runtime"
        "${OFSL_ROOT}/cpp/c_api"
)
if(WIN32 AND NOT EMSCRIPTEN)
    target_link_libraries(ofsl_runtime PUBLIC bcrypt)
endif()

if(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION AND NOT OFSL_TARGET_WASM AND _ofsl_network_native_provider_modules)
    ofsl_register_network_native_provider_targets(${_ofsl_network_native_provider_modules})
endif()

if(NOT OFSL_TARGET_WASM)
    foreach(_library IN LISTS OFSL_NATIVE_LIBRARY_IDS)
        ofsl_add_native_library_group(${_library})
    endforeach()
endif()

if(OFSL_MODULES)
    list(LENGTH OFSL_MODULES _ofsl_module_count)
    list(LENGTH OFSL_SDK_SURFACES _ofsl_surface_count)
    if(NOT _ofsl_module_count EQUAL _ofsl_surface_count)
        message(FATAL_ERROR "OFSL_MODULES and OFSL_SDK_SURFACES must have identical lengths")
    endif()
    math(EXPR _ofsl_last_module_index "${_ofsl_module_count} - 1")
    foreach(_ofsl_module_index RANGE 0 ${_ofsl_last_module_index})
        list(GET OFSL_MODULES ${_ofsl_module_index} _ofsl_module_name)
        list(GET OFSL_SDK_SURFACES ${_ofsl_module_index} _ofsl_sdk_surface)
        ofsl_add_module("${_ofsl_module_name}" "${_ofsl_sdk_surface}")
    endforeach()
else()
    ofsl_add_module("${OFSL_MODULE}" "${OFSL_SDK_SURFACE}")
endif()

if(NOT OFSL_TARGET_WASM)
    ofsl_add_network_authorization_native_test()
    ofsl_add_crypto_baseline_native_test()
endif()
