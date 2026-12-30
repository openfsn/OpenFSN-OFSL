# @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
# @aiep ofsl-network-v2-7-native-provider-migration-plan#feature/provider-dependencies
# OFSL Native Network Provider 目标注册：以 AWS-LC + llhttp + nghttp2 + ngtcp2 + nghttp3 + libcurl + libuv 替代 mbedTLS/CivetWeb。

function(ofsl_compute_network_runtime_build_id out_var)
    set(_build_id_inputs
        "${OFSL_ROOT}/cmake/ofsl-network-native-targets.cmake"
        "${OFSL_ROOT}/third_party/network-provider-dependencies.json"
        "${OFSL_ROOT}/cpp/runtime/ofsn_context.h"
        "${OFSL_ROOT}/cpp/runtime/ofsn_context_internal.hpp"
        "${OFSL_ROOT}/cpp/runtime/ofsn_status.h"
        "${OFSL_ROOT}/cpp/runtime/ofsn_utf8.h"
        "${OFSL_ROOT}/cpp/pal/network/libcurl_uv_multi.hpp"
        "${OFSL_ROOT}/cpp/pal/network/libcurl_uv_multi_test_access.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_address_resolver.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_ascii.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_dns_provider.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_http_cookie_jar.inc"
        "${OFSL_ROOT}/cpp/pal/network/network_http_cookie_support.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_http_provider.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_http_provider_test_access.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_http_redirect_methods.inc"
        "${OFSL_ROOT}/cpp/pal/network/network_http_request_setup.inc"
        "${OFSL_ROOT}/cpp/pal/network/network_http_tls_setup.inc"
        "${OFSL_ROOT}/cpp/pal/network/network_native_runtime.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_native_runtime_test_access.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_operation_deadline.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_provider.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_quic_internal.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_quic_provider.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_server_provider.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_tcp_provider.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_tcp_tls_setup.inc"
        "${OFSL_ROOT}/cpp/pal/network/network_tls_helpers.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_tls_material.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_tls_socket.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_udp_provider.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_h3_handshake.inc"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_internal.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_static.inc"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_test_access.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_ws_frames.inc"
        "${OFSL_ROOT}/cpp/pal/network/network_websocket_provider.hpp"
        "${OFSL_ROOT}/cpp/pal/network/network_native_runtime.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_tls_helpers.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_dns_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_tcp_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_udp_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_http_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_websocket_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_quic_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_quic_connection.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_quic_stream.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_session.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_transport.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_http1_ws.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_h2.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_h3.cpp"
    )
    set(_seed "abi=1;version=${OFSL_VERSION};system=${CMAKE_SYSTEM_NAME};processor=${CMAKE_SYSTEM_PROCESSOR};compiler=${CMAKE_CXX_COMPILER_ID}")
    foreach(_input IN LISTS _build_id_inputs)
        if(EXISTS "${_input}")
            file(SHA256 "${_input}" _input_sha256)
            string(APPEND _seed ";${_input_sha256}")
        endif()
    endforeach()
    string(SHA256 _build_id "${_seed}")
    set(${out_var} "${_build_id}" PARENT_SCOPE)
endfunction()

function(ofsl_collect_network_native_runtime_sources out_var)
    set(_runtime_sources
        "${OFSL_ROOT}/cpp/pal/network/network_native_runtime.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_tls_helpers.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_dns_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_tcp_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_udp_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_http_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_websocket_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_quic_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_quic_connection.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_quic_stream.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_provider.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_session.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_transport.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_http1_ws.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_h2.cpp"
        "${OFSL_ROOT}/cpp/pal/network/network_unified_server_h3.cpp"
    )
    foreach(_runtime_source IN LISTS _runtime_sources)
        if(NOT EXISTS "${_runtime_source}")
            message(FATAL_ERROR "OFSL Native Network runtime source is missing: ${_runtime_source}")
        endif()
    endforeach()
    set(${out_var} ${_runtime_sources} PARENT_SCOPE)
endfunction()

function(ofsl_require_network_provider_dependency dependency_id)
    ofsl_validate_network_provider_dependency("${dependency_id}")
    set(_dependency_cmakeTarget "${${dependency_id}_TARGET}")
    if(NOT TARGET "${_dependency_cmakeTarget}")
        ofsl_network_provider_lock_value("${dependency_id}" "sourceUrl" _dependency_sourceUrl)
        ofsl_network_provider_lock_value("${dependency_id}" "sourceSha256" _dependency_sourceSha256)
        ofsl_network_provider_lock_value("${dependency_id}" "licenseSpdx" _dependency_licenseSpdx)
        ofsl_network_provider_lock_value("${dependency_id}" "vendorMarker" _dependency_vendorMarker)
        set(_marker_path "${OFSL_NETWORK_PROVIDER_VENDOR_ROOT}/${_dependency_vendorMarker}")
        message(FATAL_ERROR
            "OFSL Native Network Provider ${dependency_id} target is missing after marker validation; "
            "source=${_dependency_sourceUrl}; sha256=${_dependency_sourceSha256}; "
            "license=${_dependency_licenseSpdx}; marker=${_marker_path}; target=${_dependency_cmakeTarget}")
    endif()
    set(${dependency_id}_TARGET "${_dependency_cmakeTarget}" PARENT_SCOPE)
endfunction()

function(ofsl_add_network_provider_wrapper dependency_id upstream_target)
    ofsl_validate_network_provider_dependency("${dependency_id}")
    set(_wrapper_target "${${dependency_id}_TARGET}")
    if(TARGET "${_wrapper_target}")
        return()
    endif()
    if(NOT TARGET "${upstream_target}")
        message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} upstream target is missing: ${upstream_target}")
    endif()
    add_library("${_wrapper_target}" INTERFACE)
    target_link_libraries("${_wrapper_target}" INTERFACE "${upstream_target}")
endfunction()

function(ofsl_apply_network_native_provider_compile_definitions target module_name)
    if(NOT OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION)
        return()
    endif()
    ofsl_compute_network_runtime_build_id(_network_runtime_build_id)
    target_compile_definitions(${target} PRIVATE
        OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION=1
        "OFSL_NETWORK_RUNTIME_BUILD_ID=\"${_network_runtime_build_id}\""
    )
    if(MSVC)
        target_compile_options(${target} PRIVATE /utf-8)
    endif()
endfunction()

function(ofsl_apply_network_provider_msvc_encoding target)
    if(NOT MSVC)
        return()
    endif()
    target_compile_options(${target} PRIVATE /utf-8)
endfunction()

function(ofsl_apply_network_capability_native_unit_compile_definition target module_name)
    if(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION AND "${module_name}" STREQUAL "network_capability")
        # WHY：Capability 只报告本库目标已编入的 provider，不能借通用 migration 宏宣称 DNS 等其它 unit 可用。
        target_compile_definitions(${target} PRIVATE OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY=1)
    endif()
endfunction()

function(ofsl_apply_network_capability_harness_compile_definition target module_name)
    if(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION AND "${module_name}" STREQUAL "network_capability")
        target_compile_definitions(${target} PRIVATE OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY=1)
    endif()
endfunction()

# 只在 libcurl 子目录内优先使用仓内查找模块，函数返回即恢复调用方搜索路径。
function(ofsl_add_network_libcurl)
    include("${OFSL_ROOT}/cmake/ofsl-zlib.cmake")
    ofsl_define_private_zlib()
    list(PREPEND CMAKE_MODULE_PATH "${OFSL_ROOT}/cmake/find-modules")
    set(CMAKE_FIND_PACKAGE_PREFER_CONFIG OFF)
    set(CURL_ZLIB ON CACHE STRING "让 libcurl 复用 OFSL 私有 zlib" FORCE)
    # 预置 AWS-LC 能力探测结果，避免配置阶段链接尚未构建的静态归档。
    set(HAVE_BORINGSSL 0 CACHE INTERNAL "AWS-LC 不是 BoringSSL 上游")
    set(HAVE_AWSLC 1 CACHE INTERNAL "启用 AWS-LC TLS 后端")
    set(HAVE_SSL_CTX_SET_QUIC_METHOD 1 CACHE INTERNAL "AWS-LC 提供 QUIC TLS 钩子")
    set(HAVE_SSL_SET0_WBIO 1 CACHE INTERNAL "AWS-LC 提供 SSL_set0_wbio")
    set(HAVE_OPENSSL_SRP 0 CACHE INTERNAL "AWS-LC 不启用 SRP")
    # 预置仓内静态 nghttp2/ngtcp2/nghttp3 路径与目标，避免 libcurl 自带 FindNG* 找不到未构建产物。
    set(NGHTTP2_INCLUDE_DIR "${CMAKE_BINARY_DIR}/third_party/ofsl-nghttp2/include" CACHE PATH "OFSL 私有 nghttp2 头文件" FORCE)
    set(NGHTTP2_LIBRARY "ofsl_nghttp2" CACHE STRING "OFSL 私有 nghttp2 目标" FORCE)
    set(NGTCP2_INCLUDE_DIR "${CMAKE_BINARY_DIR}/third_party/ofsl-ngtcp2/include" CACHE PATH "OFSL 私有 ngtcp2 头文件" FORCE)
    set(NGTCP2_LIBRARY "ofsl_ngtcp2" CACHE STRING "OFSL 私有 ngtcp2 目标" FORCE)
    set(ngtcp2_crypto_boringssl_LIBRARY "ofsl_ngtcp2_crypto_boringssl" CACHE STRING "OFSL 私有 ngtcp2 BoringSSL 后端" FORCE)
    set(NGHTTP3_INCLUDE_DIR "${CMAKE_BINARY_DIR}/third_party/ofsl-nghttp3/include" CACHE PATH "OFSL 私有 nghttp3 头文件" FORCE)
    set(NGHTTP3_LIBRARY "ofsl_nghttp3" CACHE STRING "OFSL 私有 nghttp3 目标" FORCE)
    add_subdirectory("${libcurl_SOURCE_DIR}" "${CMAKE_CURRENT_BINARY_DIR}/third_party/network-provider/libcurl" EXCLUDE_FROM_ALL)
    get_target_property(_zlib_owner ZLIB::ZLIB ALIASED_TARGET)
    if(NOT _zlib_owner STREQUAL "ofsl_zlib")
        message(FATAL_ERROR "libcurl 未绑定仓内 ofsl_zlib")
    endif()
endfunction()

function(ofsl_add_network_wrapper_alias wrapper_name)
    if(TARGET "${wrapper_name}")
        return()
    endif()
    add_library("${wrapper_name}" INTERFACE)
    target_link_libraries("${wrapper_name}" INTERFACE ${ARGN})
endfunction()

function(ofsl_register_network_native_provider_targets)
    if(EMSCRIPTEN)
        message(FATAL_ERROR "OFSL Native Network Provider targets are Native-only and must not be registered for WASM")
    endif()
    set(_provider_modules ${ARGV})
    if("${_provider_modules}" STREQUAL "")
        message(FATAL_ERROR "OFSL Native Network Provider target registration requires at least one supported Network unit")
    endif()
    set(_requires_shared_runtime FALSE)
    foreach(_provider_module IN LISTS _provider_modules)
        if("${_provider_module}" STREQUAL "network_capability" OR "${_provider_module}" STREQUAL "network_cidr")
        elseif("${_provider_module}" STREQUAL "network_dns"
            OR "${_provider_module}" STREQUAL "network_tcp"
            OR "${_provider_module}" STREQUAL "network_udp"
            OR "${_provider_module}" STREQUAL "network_http"
            OR "${_provider_module}" STREQUAL "network_websocket"
            OR "${_provider_module}" STREQUAL "network_server"
            OR "${_provider_module}" STREQUAL "network_quic"
            OR "${_provider_module}" STREQUAL "network_tls")
            set(_requires_shared_runtime TRUE)
        else()
            message(FATAL_ERROR "OFSL Native Network Provider does not support unit: ${_provider_module}")
        endif()
    endforeach()
    set(_dependency_ids "")
    if(_requires_shared_runtime)
        # WHY：runtime 是所有 Native PAL 和第三方状态的唯一 owner，即使单 unit 构建也不能生成依赖不完整的同名 DLL。
        set(_dependency_ids libuv libcurl aws-lc llhttp nghttp2 nghttp3 ngtcp2)
    endif()
    foreach(_dependency_id IN LISTS _dependency_ids)
        ofsl_validate_network_provider_dependency("${_dependency_id}")
    endforeach()

    if(_requires_shared_runtime)
        include("${OFSL_ROOT}/cmake/ofsl-awslc.cmake")
        include("${OFSL_ROOT}/cmake/ofsl-llhttp.cmake")
        include("${OFSL_ROOT}/cmake/ofsl-nghttp2.cmake")
        include("${OFSL_ROOT}/cmake/ofsl-nghttp3.cmake")
        include("${OFSL_ROOT}/cmake/ofsl-ngtcp2.cmake")
    endif()

    if("aws-lc" IN_LIST _dependency_ids)
        ofsl_define_private_awslc()
        ofsl_add_network_wrapper_alias(ofsl_network_awslc ofsl_awslc)
        foreach(_awslc_archive IN ITEMS crypto ssl)
            if(TARGET "${_awslc_archive}")
                ofsl_set_output_dirs("${_awslc_archive}" "${OFSL_NATIVE_OUTPUT_ROOT}/network-providers")
            endif()
        endforeach()
    endif()

    if("llhttp" IN_LIST _dependency_ids)
        ofsl_define_private_llhttp()
        ofsl_add_network_wrapper_alias(ofsl_network_llhttp ofsl_llhttp)
        ofsl_set_output_dirs(ofsl_llhttp "${OFSL_NATIVE_OUTPUT_ROOT}/network-providers")
    endif()

    if("nghttp2" IN_LIST _dependency_ids)
        ofsl_define_private_nghttp2()
        ofsl_add_network_wrapper_alias(ofsl_network_nghttp2 ofsl_nghttp2)
        ofsl_set_output_dirs(ofsl_nghttp2 "${OFSL_NATIVE_OUTPUT_ROOT}/network-providers")
    endif()

    if("nghttp3" IN_LIST _dependency_ids)
        ofsl_define_private_nghttp3()
        ofsl_add_network_wrapper_alias(ofsl_network_nghttp3 ofsl_nghttp3)
        ofsl_set_output_dirs(ofsl_nghttp3 "${OFSL_NATIVE_OUTPUT_ROOT}/network-providers")
    endif()

    if("ngtcp2" IN_LIST _dependency_ids)
        ofsl_define_private_ngtcp2()
        ofsl_add_network_wrapper_alias(ofsl_network_ngtcp2 ofsl_ngtcp2_crypto_boringssl ofsl_ngtcp2)
        ofsl_set_output_dirs(ofsl_ngtcp2 "${OFSL_NATIVE_OUTPUT_ROOT}/network-providers")
        ofsl_set_output_dirs(ofsl_ngtcp2_crypto_boringssl "${OFSL_NATIVE_OUTPUT_ROOT}/network-providers")
    endif()

    if("libuv" IN_LIST _dependency_ids)
        if(NOT TARGET uv_a)
            if(NOT EXISTS "${libuv_SOURCE_DIR}/CMakeLists.txt")
                message(FATAL_ERROR "OFSL Native Network Provider libuv source CMakeLists.txt is missing: ${libuv_SOURCE_DIR}")
            endif()
            set(LIBUV_BUILD_SHARED OFF CACHE BOOL "Build the pinned libuv provider statically" FORCE)
            set(LIBUV_BUILD_TESTS OFF CACHE BOOL "Do not build libuv tests inside OFSL" FORCE)
            set(LIBUV_BUILD_BENCH OFF CACHE BOOL "Do not build libuv benchmarks inside OFSL" FORCE)
            add_subdirectory("${libuv_SOURCE_DIR}" "${CMAKE_CURRENT_BINARY_DIR}/third_party/network-provider/libuv" EXCLUDE_FROM_ALL)
            if(NOT TARGET uv_a)
                message(FATAL_ERROR "OFSL Native Network Provider libuv target uv_a is missing after source build")
            endif()
            set_target_properties(uv_a PROPERTIES OUTPUT_NAME "ofsl_network_libuv")
            if(WIN32)
                set_target_properties(uv_a PROPERTIES PREFIX "")
            endif()
            ofsl_set_output_dirs(uv_a "${OFSL_NATIVE_OUTPUT_ROOT}/network-providers")
        endif()
        ofsl_add_network_provider_wrapper(libuv uv_a)
        if(WIN32)
            target_link_libraries(ofsl_network_libuv INTERFACE dbghelp)
        endif()
    endif()

    if("libcurl" IN_LIST _dependency_ids)
        if(NOT EXISTS "${libcurl_SOURCE_DIR}/CMakeLists.txt")
            message(FATAL_ERROR "OFSL Native Network Provider libcurl source CMakeLists.txt is missing: ${libcurl_SOURCE_DIR}")
        endif()
        set(BUILD_CURL_EXE OFF CACHE BOOL "Do not build the libcurl executable inside OFSL" FORCE)
        set(BUILD_SHARED_LIBS OFF CACHE BOOL "Build the pinned libcurl provider statically" FORCE)
        set(BUILD_STATIC_LIBS ON CACHE BOOL "Build the pinned libcurl provider statically" FORCE)
        set(CURL_DISABLE_INSTALL ON CACHE BOOL "Do not install libcurl from the OFSL build" FORCE)
        set(CURL_ENABLE_EXPORT_TARGET OFF CACHE BOOL "Do not export libcurl targets from the OFSL build" FORCE)
        set(CURL_USE_PKGCONFIG OFF CACHE BOOL "Do not discover libcurl dependencies from the host" FORCE)
        set(CURL_USE_OPENSSL ON CACHE BOOL "Use pinned static AWS-LC for libcurl" FORCE)
        set(CURL_USE_MBEDTLS OFF CACHE BOOL "Disable mbedTLS for libcurl" FORCE)
        set(ENABLE_WEBSOCKETS ON CACHE BOOL "Enable the pinned libcurl WebSocket implementation" FORCE)
        set(ENABLE_UNIX_SOCKETS ON CACHE BOOL "Enable Unix domain sockets for libcurl" FORCE)
        set(CURL_USE_UNIX_SOCKETS ON CACHE BOOL "Enable Unix domain sockets for libcurl" FORCE)
        set(CURL_USE_SCHANNEL OFF CACHE BOOL "Do not use host Schannel for libcurl" FORCE)
        set(CURL_USE_SECTRANSP OFF CACHE BOOL "禁用 libcurl 宿主 Secure Transport" FORCE)
        set(CURL_USE_BEARSSL OFF CACHE BOOL "禁用 libcurl 宿主 BearSSL" FORCE)
        set(CURL_USE_WOLFSSL OFF CACHE BOOL "禁用 libcurl 宿主 wolfSSL" FORCE)
        set(CURL_USE_GNUTLS OFF CACHE BOOL "禁用 libcurl 宿主 GnuTLS" FORCE)
        set(CURL_USE_RUSTLS OFF CACHE BOOL "禁用 libcurl 宿主 Rustls" FORCE)
        set(CURL_WINDOWS_SSPI OFF CACHE BOOL "禁用 libcurl Windows SSPI" FORCE)
        set(USE_OPENSSL_QUIC OFF CACHE BOOL "禁用 libcurl 宿主 OpenSSL QUIC" FORCE)
        set(USE_NGHTTP2 ON CACHE BOOL "Use pinned static nghttp2 for libcurl" FORCE)
        set(USE_NGTCP2 ON CACHE BOOL "Use pinned static ngtcp2 and nghttp3 for libcurl" FORCE)
        set(USE_QUICHE OFF CACHE BOOL "禁用 libcurl 宿主 quiche" FORCE)
        set(USE_MSH3 OFF CACHE BOOL "禁用 libcurl 宿主 msquic" FORCE)
        set(CURL_DISABLE_LDAP ON CACHE BOOL "仅 HTTP libcurl Provider 禁用 LDAP" FORCE)
        set(CURL_DISABLE_LDAPS ON CACHE BOOL "仅 HTTP libcurl Provider 禁用 LDAPS" FORCE)
        set(USE_WIN32_LDAP OFF CACHE BOOL "禁用 libcurl Windows LDAP" FORCE)
        set(USE_LIBIDN2 OFF CACHE BOOL "禁用 libcurl 宿主 libidn2" FORCE)
        set(USE_APPLE_IDN OFF CACHE BOOL "禁用 libcurl 宿主 Apple IDN" FORCE)
        set(CURL_USE_LIBSSH2 OFF CACHE BOOL "禁用 libcurl 宿主 libssh2" FORCE)
        set(CURL_USE_LIBSSH OFF CACHE BOOL "禁用 libcurl 宿主 libssh" FORCE)
        set(CURL_USE_WOLFSSH OFF CACHE BOOL "禁用 libcurl 宿主 wolfSSH" FORCE)
        set(CURL_USE_GSASL OFF CACHE BOOL "禁用 libcurl 宿主 libgsasl" FORCE)
        set(CURL_USE_GSSAPI OFF CACHE BOOL "禁用 libcurl 宿主 GSSAPI" FORCE)
        set(CURL_BROTLI OFF CACHE BOOL "Do not use a host Brotli for libcurl" FORCE)
        set(CURL_ZSTD OFF CACHE BOOL "Do not use a host Zstd for libcurl" FORCE)
        set(CURL_USE_LIBPSL OFF CACHE BOOL "Do not use a host libpsl for libcurl" FORCE)
        set(ENABLE_ARES OFF CACHE BOOL "Do not use a host c-ares for libcurl" FORCE)
        ofsl_add_network_libcurl()
        if(NOT TARGET libcurl_static)
            message(FATAL_ERROR "OFSL Native Network Provider libcurl target libcurl_static is missing after source build")
        endif()
        if(MSVC)
            if(NOT TARGET libcurl_object)
                message(FATAL_ERROR "OFSL Native Network Provider libcurl object target libcurl_object is missing after source build")
            endif()
            ofsl_apply_network_provider_msvc_encoding(libcurl_object)
        endif()
        ofsl_apply_network_provider_msvc_encoding(libcurl_static)
        set_target_properties(libcurl_static PROPERTIES OUTPUT_NAME "ofsl_network_libcurl")
        if(WIN32)
            set_target_properties(libcurl_static PROPERTIES PREFIX "")
        else()
            set_target_properties(libcurl_static PROPERTIES PREFIX "lib")
        endif()
        ofsl_set_output_dirs(libcurl_static "${OFSL_NATIVE_OUTPUT_ROOT}/network-providers")
        ofsl_add_network_provider_wrapper(libcurl libcurl_static)
        target_link_libraries(ofsl_network_libcurl INTERFACE
            ofsl_network_nghttp2
            ofsl_network_ngtcp2
            ofsl_network_nghttp3
            ofsl_network_awslc
        )
    endif()

    if(_requires_shared_runtime AND NOT TARGET ofsl_network_native_runtime)
        ofsl_collect_network_native_runtime_sources(_runtime_sources)
        ofsl_compute_network_runtime_build_id(_network_runtime_build_id)
        # WHY：全部 Network profile 共享同一 DLL；它集中静态第三方依赖和全部 PAL，避免每个 unit 复制全局状态。
        add_library(ofsl_network_native_runtime SHARED ${_runtime_sources})
        ofsl_apply_module_includes(ofsl_network_native_runtime "network")
        target_compile_features(ofsl_network_native_runtime PUBLIC cxx_std_20)
        target_compile_definitions(ofsl_network_native_runtime PRIVATE
            OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION=1
            OFSL_NETWORK_NATIVE_RUNTIME_EXPORTS=1
            "OFSL_NETWORK_RUNTIME_BUILD_ID=\"${_network_runtime_build_id}\""
        )
        ofsl_apply_msvc_reproducible(ofsl_network_native_runtime)
        target_include_directories(ofsl_network_native_runtime
            PUBLIC "${OFSL_ROOT}/cpp/pal/network"
            PRIVATE
                "${OFSL_ROOT}/cpp/c_api"
                "${OFSL_ROOT}/cpp/runtime"
                "${libuv_SOURCE_DIR}/include"
        )
        target_link_libraries(ofsl_network_native_runtime PRIVATE
            ofsl_runtime
            ofsl_network_libuv
            ofsl_network_libcurl
            ofsl_network_llhttp
            ofsl_network_nghttp2
            ofsl_network_ngtcp2
            ofsl_network_nghttp3
            ofsl_network_awslc
        )
        if(WIN32)
            target_link_libraries(ofsl_network_native_runtime PRIVATE dnsapi crypt32)
        elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux")
            target_link_libraries(ofsl_network_native_runtime PRIVATE resolv)
        endif()
        if(UNIX AND NOT APPLE AND NOT EMSCRIPTEN)
            # WHY：组件包禁止符号链接，因此直接输出带 ABI 主版本的实体文件名并绑定匹配 DT_SONAME。
            target_link_options(ofsl_network_native_runtime PRIVATE
                "-Wl,--exclude-libs,ALL"
                "-Wl,-Bsymbolic"
                "-Wl,-soname,libofsl_network_native_runtime_v1.so.1"
            )
            set_target_properties(ofsl_network_native_runtime PROPERTIES
                SUFFIX ".so.1"
            )
        endif()
        ofsl_apply_network_provider_msvc_encoding(ofsl_network_native_runtime)
        set_target_properties(ofsl_network_native_runtime PROPERTIES
            OUTPUT_NAME "ofsl_network_native_runtime_v1"
            WINDOWS_EXPORT_ALL_SYMBOLS ON
        )
        ofsl_set_output_dirs(ofsl_network_native_runtime "${OFSL_NATIVE_OUTPUT_ROOT}/network-providers")
    endif()
endfunction()
