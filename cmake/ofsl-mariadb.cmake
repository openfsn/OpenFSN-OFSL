include_guard(GLOBAL)

# 固定版 MariaDB Connector/C 3.4.11 动态库目标（LGPL-2.1）；仅限可信 Native 服务端，严禁进入 WASM。
function(ofsl_mariadb_apply_multiarch_include directory include_dir)
    get_property(_targets DIRECTORY "${directory}" PROPERTY BUILDSYSTEM_TARGETS)
    foreach(_target IN LISTS _targets)
        get_target_property(_target_type ${_target} TYPE)
        if(_target_type MATCHES "^(STATIC_LIBRARY|SHARED_LIBRARY|MODULE_LIBRARY|OBJECT_LIBRARY|EXECUTABLE)$")
            target_include_directories(${_target} BEFORE PRIVATE "${include_dir}")
        endif()
    endforeach()
    get_property(_subdirectories DIRECTORY "${directory}" PROPERTY SUBDIRECTORIES)
    foreach(_subdirectory IN LISTS _subdirectories)
        ofsl_mariadb_apply_multiarch_include("${_subdirectory}" "${include_dir}")
    endforeach()
endfunction()

function(ofsl_define_private_mariadb)
    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        message(FATAL_ERROR "MariaDB Connector/C 仅允许可信 Native 服务端构建，严禁编入 Web/WASM")
    endif()
    if(TARGET ofsl_mariadb AND TARGET MySQL::MySQL)
        return()
    endif()
    if(TARGET ofsl_mariadb OR TARGET MySQL::MySQL)
        message(FATAL_ERROR "ofsl_mariadb 与 MySQL::MySQL 必须作为同一组目标接入")
    endif()

    set(_mariadb_source_dir "${OFSL_ROOT}/third_party/mariadb-connector-c")
    set(_mariadb_binary_dir "${CMAKE_CURRENT_BINARY_DIR}/ofsl-deps/mariadb-connector-c")
    if(NOT EXISTS "${_mariadb_source_dir}/CMakeLists.txt")
        message(FATAL_ERROR "缺少 vendored MariaDB Connector/C 源码：${_mariadb_source_dir}")
    endif()

    # 强制动态库交付（LGPL-2.1），禁用单元测试/curl/文档/工具；Windows 默认走内置 Schannel。
    set(INSTALL_PLUGINDIR "lib/mariadb/plugin" CACHE STRING "" FORCE)
    set(WITH_UNIT_TESTS OFF CACHE BOOL "" FORCE)
    set(WITH_CURL OFF CACHE BOOL "" FORCE)
    set(WITH_EXTERNAL_ZLIB OFF CACHE BOOL "" FORCE)
    set(WITH_TOOLS OFF CACHE BOOL "" FORCE)
    set(WITH_DYNCOL OFF CACHE BOOL "" FORCE)
    set(WITH_BOOST_CONTEXT OFF CACHE BOOL "" FORCE)
    set(ENABLED_LOCAL_INFILE "OFF" CACHE STRING "" FORCE)
    # 将常用认证插件编入 libmariadb 动态库本身，避免单 DLL 部署时缺失外部插件目录。
    set(CLIENT_PLUGIN_CACHING_SHA2_PASSWORD "STATIC" CACHE STRING "" FORCE)
    set(CLIENT_PLUGIN_CLIENT_ED25519 "STATIC" CACHE STRING "" FORCE)
    set(CLIENT_PLUGIN_SHA256_PASSWORD "STATIC" CACHE STRING "" FORCE)
    set(CLIENT_PLUGIN_MYSQL_CLEAR_PASSWORD "STATIC" CACHE STRING "" FORCE)
    set(CLIENT_PLUGIN_DIALOG "STATIC" CACHE STRING "" FORCE)
    set(CLIENT_PLUGIN_PARSEC "STATIC" CACHE STRING "" FORCE)
    set(CLIENT_PLUGIN_PVIO_SHMEM "STATIC" CACHE STRING "" FORCE)
    set(CLIENT_PLUGIN_AUTH_GSSAPI_CLIENT "OFF" CACHE STRING "" FORCE)
    set(CLIENT_PLUGIN_REMOTE_IO "OFF" CACHE STRING "" FORCE)
    set(CLIENT_PLUGIN_ZSTD "OFF" CACHE STRING "" FORCE)
    if(WIN32)
        set(WITH_MSI OFF CACHE BOOL "" FORCE)
        set(WITH_SIGNCODE OFF CACHE BOOL "" FORCE)
        set(WITH_RTC OFF CACHE BOOL "" FORCE)
        set(WITH_ICONV OFF CACHE BOOL "" FORCE)
        set(WITH_SSL "SCHANNEL" CACHE STRING "" FORCE)
    else()
        set(WITH_MYSQLCOMPAT OFF CACHE BOOL "" FORCE)
        set(WITH_DOCS OFF CACHE BOOL "" FORCE)
        set(WITH_SSL "OPENSSL" CACHE STRING "" FORCE)
        # 上游在 OpenSSL 未找到时会继续生成无 TLS 的 libmariadb；可信服务端构建必须 fail-closed。
        find_package(OpenSSL REQUIRED)
        if(NOT OPENSSL_FOUND OR NOT OPENSSL_INCLUDE_DIR
            OR NOT OPENSSL_SSL_LIBRARY OR NOT OPENSSL_CRYPTO_LIBRARY)
            message(FATAL_ERROR "MariaDB Connector/C 必须使用完整 OpenSSL 开发文件启用 TLS")
        endif()
        if(DEFINED OPENSSL_MULTIARCH_INCLUDE_DIR AND NOT "${OPENSSL_MULTIARCH_INCLUDE_DIR}" STREQUAL "")
            if(NOT IS_DIRECTORY "${OPENSSL_MULTIARCH_INCLUDE_DIR}"
                OR NOT EXISTS "${OPENSSL_MULTIARCH_INCLUDE_DIR}/openssl/configuration.h")
                message(FATAL_ERROR "OPENSSL_MULTIARCH_INCLUDE_DIR 必须包含匹配的 openssl/configuration.h")
            endif()
        endif()
    endif()

    add_subdirectory("${_mariadb_source_dir}" "${_mariadb_binary_dir}" EXCLUDE_FROM_ALL)

    if(DEFINED OPENSSL_MULTIARCH_INCLUDE_DIR AND NOT "${OPENSSL_MULTIARCH_INCLUDE_DIR}" STREQUAL "")
        ofsl_mariadb_apply_multiarch_include("${_mariadb_source_dir}" "${OPENSSL_MULTIARCH_INCLUDE_DIR}")
    endif()

    if(NOT TARGET libmariadb)
        message(FATAL_ERROR "MariaDB Connector/C 未生成动态库目标 libmariadb")
    endif()
    get_target_property(_mariadb_type libmariadb TYPE)
    if(NOT _mariadb_type STREQUAL "SHARED_LIBRARY")
        message(FATAL_ERROR "MariaDB Connector/C 必须以 LGPL-2.1 动态库（SHARED_LIBRARY）形式交付，实际类型：${_mariadb_type}")
    endif()

    if(WIN32 AND TARGET mariadb_obj)
        # 上游独立构建时才设 WIN32_LEAN_AND_MEAN；作为 subproject 须补上以避免 winsock.h/winsock2.h 冲突。
        target_compile_definitions(mariadb_obj PRIVATE WIN32_LEAN_AND_MEAN NOGDI)
    endif()
    if(DEFINED OFSL_NATIVE_OUTPUT_ROOT AND NOT "${OFSL_NATIVE_OUTPUT_ROOT}" STREQUAL "")
        ofsl_set_output_dirs(libmariadb "${OFSL_NATIVE_OUTPUT_ROOT}/database")
    endif()

    add_library(ofsl_mariadb INTERFACE)
    target_link_libraries(ofsl_mariadb INTERFACE libmariadb)
    if(WIN32)
        # Windows 下延迟加载 libmariadb.dll（FIX-16 / SEC-32），并强制拉入绝对路径通知钩子阻断 CWD/PATH 回退。
        add_library(ofsl_mariadb_delayload STATIC
            "${OFSL_ROOT}/cpp/core/database/win/database_mariadb_delayload_win.cpp"
        )
        ofsl_apply_hardening_options(ofsl_mariadb_delayload)
        ofsl_apply_msvc_reproducible(ofsl_mariadb_delayload)
        if(MSVC)
            # 强制 /utf-8 与 /W4 /WX，防止中文注释在非 UTF-8 代码页（如 CP936）下误吞换行符。
            target_compile_options(ofsl_mariadb_delayload PRIVATE /utf-8 /W4 /WX)
        endif()
        target_compile_definitions(ofsl_mariadb_delayload PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX)
        if(CMAKE_SIZEOF_VOID_P EQUAL 4)
            set(_ofsl_mariadb_hook_symbol "___pfnDliNotifyHook2")
        else()
            set(_ofsl_mariadb_hook_symbol "__pfnDliNotifyHook2")
        endif()
        target_link_libraries(ofsl_mariadb INTERFACE ofsl_mariadb_delayload delayimp.lib)
        target_link_options(ofsl_mariadb INTERFACE
            "/DELAYLOAD:libmariadb.dll"
            "/INCLUDE:${_ofsl_mariadb_hook_symbol}"
        )
    endif()
    target_include_directories(ofsl_mariadb SYSTEM INTERFACE
        "${_mariadb_source_dir}/include"
        "${_mariadb_binary_dir}/include"
    )
    add_library(MySQL::MySQL ALIAS ofsl_mariadb)
endfunction()
