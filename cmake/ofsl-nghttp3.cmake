# @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
# OFSL 私有 nghttp3 v1.9.0 纯 CMake 静态适配层（零修改 third_party/nghttp3 上游源码）。
include_guard(GLOBAL)

include(CheckIncludeFile)
include(CheckSymbolExists)
include(CheckTypeSize)

function(ofsl_define_private_nghttp3)
    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        message(FATAL_ERROR "OFSL vendored nghttp3 is Native-only and must not be registered for WASM")
    endif()
    if(TARGET ofsl_nghttp3)
        return()
    endif()

    set(_ofsl_nghttp3_root "${OFSL_ROOT}/third_party/nghttp3")
    if(NOT EXISTS "${_ofsl_nghttp3_root}/lib/includes/nghttp3/nghttp3.h" OR NOT EXISTS "${_ofsl_nghttp3_root}/cmakeconfig.h.in")
        message(FATAL_ERROR "OFSL vendored nghttp3 source is missing under ${_ofsl_nghttp3_root}")
    endif()

    set(_ofsl_nghttp3_gen_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-nghttp3")
    set(_ofsl_nghttp3_inc_dir "${_ofsl_nghttp3_gen_dir}/include")
    file(MAKE_DIRECTORY "${_ofsl_nghttp3_inc_dir}/nghttp3")

    check_include_file("arpa/inet.h"  HAVE_ARPA_INET_H)
    check_include_file("unistd.h"     HAVE_UNISTD_H)
    check_include_file("sys/endian.h" HAVE_SYS_ENDIAN_H)
    check_include_file("endian.h"     HAVE_ENDIAN_H)
    check_include_file("byteswap.h"   HAVE_BYTESWAP_H)
    check_type_size("ssize_t" SIZEOF_SSIZE_T)
    if(SIZEOF_SSIZE_T STREQUAL "")
        set(ssize_t ptrdiff_t)
    endif()
    if(HAVE_ENDIAN_H)
        check_symbol_exists(be64toh "endian.h" HAVE_DECL_BE64TOH)
    endif()
    if(NOT HAVE_DECL_BE64TOH AND HAVE_SYS_ENDIAN_H)
        check_symbol_exists(be64toh "sys/endian.h" HAVE_DECL_BE64TOH)
    endif()
    check_symbol_exists(bswap_64 "byteswap.h" HAVE_DECL_BSWAP_64)
    if("${CMAKE_C_BYTE_ORDER}" STREQUAL "BIG_ENDIAN")
        set(WORDS_BIGENDIAN 1)
    endif()

    set(PACKAGE_VERSION "1.9.0")
    set(PACKAGE_VERSION_NUM "0x010900")
    configure_file("${_ofsl_nghttp3_root}/cmakeconfig.h.in" "${_ofsl_nghttp3_gen_dir}/config.h" @ONLY)
    configure_file("${_ofsl_nghttp3_root}/lib/includes/nghttp3/version.h.in" "${_ofsl_nghttp3_inc_dir}/nghttp3/version.h" @ONLY)
    configure_file("${_ofsl_nghttp3_root}/lib/includes/nghttp3/nghttp3.h" "${_ofsl_nghttp3_inc_dir}/nghttp3/nghttp3.h" COPYONLY)

    set(_ofsl_nghttp3_sources
        "${_ofsl_nghttp3_root}/lib/nghttp3_rcbuf.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_mem.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_str.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_conv.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_buf.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_ringbuf.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_pq.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_map.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_ksl.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_qpack.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_qpack_huffman.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_qpack_huffman_data.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_err.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_debug.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_conn.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_stream.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_frame.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_tnode.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_vec.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_gaptr.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_idtr.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_range.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_http.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_version.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_balloc.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_opl.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_objalloc.c"
        "${_ofsl_nghttp3_root}/lib/nghttp3_unreachable.c"
        "${_ofsl_nghttp3_root}/lib/sfparse/sfparse.c"
    )

    add_library(ofsl_nghttp3 STATIC ${_ofsl_nghttp3_sources})
    target_compile_definitions(ofsl_nghttp3
        PRIVATE HAVE_CONFIG_H BUILDING_NGHTTP3
        PUBLIC NGHTTP3_STATICLIB
    )
    target_include_directories(ofsl_nghttp3
        PRIVATE "${_ofsl_nghttp3_gen_dir}" "${_ofsl_nghttp3_root}/lib/includes"
        PUBLIC "${_ofsl_nghttp3_inc_dir}"
    )
    set_target_properties(ofsl_nghttp3 PROPERTIES
        OUTPUT_NAME "ofsl_nghttp3"
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        CXX_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
        MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>"
    )
    if(WIN32)
        set_target_properties(ofsl_nghttp3 PROPERTIES PREFIX "")
    endif()
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_options(ofsl_nghttp3 PRIVATE /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_nghttp3)
        endif()
    endif()
endfunction()
