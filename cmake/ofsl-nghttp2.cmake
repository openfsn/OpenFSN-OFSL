# @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
# OFSL 私有 nghttp2 v1.69.0 纯 CMake 静态适配层（零修改 third_party/nghttp2 上游源码）。
include_guard(GLOBAL)

include(CheckIncludeFile)
include(CheckFunctionExists)
include(CheckSymbolExists)
include(CheckStructHasMember)
include(CheckTypeSize)

function(ofsl_define_private_nghttp2)
    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        message(FATAL_ERROR "OFSL vendored nghttp2 is Native-only and must not be registered for WASM")
    endif()
    if(TARGET ofsl_nghttp2)
        return()
    endif()

    set(_ofsl_nghttp2_root "${OFSL_ROOT}/third_party/nghttp2")
    if(NOT EXISTS "${_ofsl_nghttp2_root}/lib/includes/nghttp2/nghttp2.h" OR NOT EXISTS "${_ofsl_nghttp2_root}/cmakeconfig.h.in")
        message(FATAL_ERROR "OFSL vendored nghttp2 source is missing under ${_ofsl_nghttp2_root}")
    endif()

    set(_ofsl_nghttp2_gen_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-nghttp2")
    set(_ofsl_nghttp2_inc_dir "${_ofsl_nghttp2_gen_dir}/include")
    file(MAKE_DIRECTORY "${_ofsl_nghttp2_inc_dir}/nghttp2")

    check_include_file("arpa/inet.h"    HAVE_ARPA_INET_H)
    check_include_file("fcntl.h"        HAVE_FCNTL_H)
    check_include_file("inttypes.h"     HAVE_INTTYPES_H)
    check_include_file("limits.h"       HAVE_LIMITS_H)
    check_include_file("netdb.h"        HAVE_NETDB_H)
    check_include_file("netinet/in.h"   HAVE_NETINET_IN_H)
    check_include_file("netinet/ip.h"   HAVE_NETINET_IP_H)
    check_include_file("pwd.h"          HAVE_PWD_H)
    check_include_file("sys/socket.h"   HAVE_SYS_SOCKET_H)
    check_include_file("sys/time.h"     HAVE_SYS_TIME_H)
    check_include_file("syslog.h"       HAVE_SYSLOG_H)
    check_include_file("unistd.h"       HAVE_UNISTD_H)
    check_include_file("windows.h"      HAVE_WINDOWS_H)
    check_type_size("ssize_t" SIZEOF_SSIZE_T)
    if(SIZEOF_SSIZE_T STREQUAL "")
        set(ssize_t ptrdiff_t)
    endif()
    check_struct_has_member("struct tm" tm_gmtoff time.h HAVE_STRUCT_TM_TM_GMTOFF)
    check_function_exists(_Exit         HAVE__EXIT)
    check_function_exists(accept4       HAVE_ACCEPT4)
    check_function_exists(clock_gettime HAVE_CLOCK_GETTIME)
    check_function_exists(mkostemp      HAVE_MKOSTEMP)
    check_function_exists(pipe2         HAVE_PIPE2)
    if(WIN32)
        check_symbol_exists(GetTickCount64 "windows.h;sysinfoapi.h" HAVE_GETTICKCOUNT64)
    endif()
    check_symbol_exists(CLOCK_MONOTONIC "time.h" HAVE_DECL_CLOCK_MONOTONIC)
    check_symbol_exists(initgroups grp.h HAVE_DECL_INITGROUPS)
    if(NOT HAVE_DECL_INITGROUPS AND HAVE_UNISTD_H)
        check_symbol_exists(initgroups unistd.h HAVE_DECL_INITGROUPS2)
        if(HAVE_DECL_INITGROUPS2)
            set(HAVE_DECL_INITGROUPS 1)
        endif()
    endif()

    if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
        set(HINT_NORETURN "__attribute__((noreturn))")
    else()
        set(HINT_NORETURN "")
    endif()

    set(PACKAGE_VERSION "1.69.0")
    set(PACKAGE_VERSION_NUM "0x014500")
    configure_file("${_ofsl_nghttp2_root}/cmakeconfig.h.in" "${_ofsl_nghttp2_gen_dir}/config.h" @ONLY)
    configure_file("${_ofsl_nghttp2_root}/lib/includes/nghttp2/nghttp2ver.h.in" "${_ofsl_nghttp2_inc_dir}/nghttp2/nghttp2ver.h" @ONLY)
    configure_file("${_ofsl_nghttp2_root}/lib/includes/nghttp2/nghttp2.h" "${_ofsl_nghttp2_inc_dir}/nghttp2/nghttp2.h" COPYONLY)

    set(_ofsl_nghttp2_sources
        "${_ofsl_nghttp2_root}/lib/nghttp2_pq.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_map.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_queue.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_frame.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_buf.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_stream.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_outbound_item.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_session.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_submit.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_helper.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_alpn.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_hd.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_hd_huffman.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_hd_huffman_data.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_version.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_priority_spec.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_option.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_callbacks.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_mem.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_http.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_rcbuf.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_extpri.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_ratelim.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_time.c"
        "${_ofsl_nghttp2_root}/lib/nghttp2_debug.c"
        "${_ofsl_nghttp2_root}/lib/sfparse.c"
    )

    add_library(ofsl_nghttp2 STATIC ${_ofsl_nghttp2_sources})
    target_compile_definitions(ofsl_nghttp2
        PRIVATE HAVE_CONFIG_H BUILDING_NGHTTP2
        PUBLIC NGHTTP2_STATICLIB
    )
    target_include_directories(ofsl_nghttp2
        PRIVATE "${_ofsl_nghttp2_gen_dir}" "${_ofsl_nghttp2_root}/lib/includes"
        PUBLIC "${_ofsl_nghttp2_inc_dir}"
    )
    set_target_properties(ofsl_nghttp2 PROPERTIES
        OUTPUT_NAME "ofsl_nghttp2"
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        CXX_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
        MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>"
    )
    if(WIN32)
        set_target_properties(ofsl_nghttp2 PROPERTIES PREFIX "")
    endif()
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_options(ofsl_nghttp2 PRIVATE /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_nghttp2)
        endif()
    endif()
endfunction()
