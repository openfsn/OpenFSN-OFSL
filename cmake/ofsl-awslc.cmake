# @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
# OFSL 私有 AWS-LC v1.73.0 纯 CMake 静态适配层（零修改 third_party/aws-lc 上游源码）。
include_guard(GLOBAL)

function(_ofsl_configure_awslc_target target_name)
    if(NOT TARGET ${target_name})
        return()
    endif()
    set_target_properties(${target_name} PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        CXX_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
        MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>"
    )
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_options(${target_name} PRIVATE /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(${target_name})
        endif()
    endif()
endfunction()

function(ofsl_define_private_awslc)
    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        message(FATAL_ERROR "OFSL vendored AWS-LC is Native-only and must not be registered for WASM")
    endif()
    if(TARGET ofsl_awslc)
        return()
    endif()

    set(_ofsl_awslc_root "${OFSL_ROOT}/third_party/aws-lc")
    if(NOT EXISTS "${_ofsl_awslc_root}/CMakeLists.txt" OR NOT EXISTS "${_ofsl_awslc_root}/include/openssl/ssl.h")
        message(FATAL_ERROR "OFSL vendored AWS-LC source is missing under ${_ofsl_awslc_root}")
    endif()

    if(NOT TARGET crypto OR NOT TARGET ssl)
        set(CMAKE_POLICY_DEFAULT_CMP0077 NEW)
        set(BUILD_TESTING OFF)
        set(BUILD_TOOL OFF CACHE BOOL "Disable AWS-LC bssl tool" FORCE)
        set(BUILD_LIBSSL ON CACHE BOOL "Build AWS-LC libssl" FORCE)
        set(BUILD_SHARED_LIBS OFF)
        set(ENABLE_FIPS_ENTROPY_CPU_JITTER OFF CACHE BOOL "Disable AWS-LC FIPS CPU jitter entropy" FORCE)
        # 禁止 AWS-LC 在配置阶段写回 third_party/aws-lc/include/openssl/{base,opensslv}.h。
        set(ENABLE_SOURCE_MODIFICATION OFF CACHE BOOL "Forbid modifying vendored AWS-LC headers" FORCE)
        set(CMAKE_POSITION_INDEPENDENT_CODE ON)
        set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

        # 守 P12 可复现：显式固定各平台汇编与工具链开关，禁止按构建机探测 nasm/perl/go 静默切换模式。
        if(WIN32)
            set(OPENSSL_NO_ASM ON CACHE BOOL "Deterministic pure-C AWS-LC build on Windows" FORCE)
            set(DISABLE_PERL ON CACHE BOOL "Disable AWS-LC Perl dependency" FORCE)
            set(DISABLE_GO ON CACHE BOOL "Disable AWS-LC Go dependency" FORCE)
        else()
            set(OPENSSL_NO_ASM OFF CACHE BOOL "Deterministic GAS assembly AWS-LC build on non-Windows" FORCE)
            set(DISABLE_PERL ON CACHE BOOL "Disable AWS-LC Perl dependency" FORCE)
            set(DISABLE_GO ON CACHE BOOL "Disable AWS-LC Go dependency" FORCE)
        endif()

        add_subdirectory("${_ofsl_awslc_root}" "${CMAKE_BINARY_DIR}/third_party/ofsl-awslc" EXCLUDE_FROM_ALL)

        if(NOT TARGET crypto OR NOT TARGET ssl)
            message(FATAL_ERROR "OFSL vendored AWS-LC targets crypto/ssl are missing after source build")
        endif()

        foreach(_awslc_internal_target IN ITEMS crypto_objects fipsmodule jitterentropy crypto ssl)
            _ofsl_configure_awslc_target(${_awslc_internal_target})
        endforeach()

        set_target_properties(crypto PROPERTIES OUTPUT_NAME "ofsl_awslc_crypto")
        set_target_properties(ssl PROPERTIES OUTPUT_NAME "ofsl_awslc_ssl")
        if(WIN32)
            set_target_properties(crypto PROPERTIES PREFIX "")
            set_target_properties(ssl PROPERTIES PREFIX "")
        endif()
    endif()

    add_library(ofsl_awslc_crypto INTERFACE)
    target_include_directories(ofsl_awslc_crypto INTERFACE "${_ofsl_awslc_root}/include")
    target_link_libraries(ofsl_awslc_crypto INTERFACE crypto)
    if(WIN32)
        target_link_libraries(ofsl_awslc_crypto INTERFACE ws2_32 advapi32 bcrypt)
    endif()

    add_library(ofsl_awslc_ssl INTERFACE)
    target_include_directories(ofsl_awslc_ssl INTERFACE "${_ofsl_awslc_root}/include")
    target_link_libraries(ofsl_awslc_ssl INTERFACE ssl ofsl_awslc_crypto)

    add_library(ofsl_awslc INTERFACE)
    target_link_libraries(ofsl_awslc INTERFACE ofsl_awslc_ssl ofsl_awslc_crypto)
endfunction()
