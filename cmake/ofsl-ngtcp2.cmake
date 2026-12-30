# @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
# OFSL 私有 ngtcp2 v1.9.1 纯 CMake 静态适配层（绑定 AWS-LC BoringSSL 接口，零修改上游源码）。
include_guard(GLOBAL)

include(CheckIncludeFile)
include(CheckSymbolExists)
include(CheckTypeSize)
include("${OFSL_ROOT}/cmake/ofsl-awslc.cmake")

function(_ofsl_configure_ngtcp2_target target_name output_name)
    set_target_properties(${target_name} PROPERTIES
        OUTPUT_NAME "${output_name}"
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        CXX_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
        MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>"
    )
    if(WIN32)
        set_target_properties(${target_name} PROPERTIES PREFIX "")
    endif()
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_options(${target_name} PRIVATE /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(${target_name})
        endif()
    endif()
endfunction()

function(ofsl_define_private_ngtcp2)
    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        message(FATAL_ERROR "OFSL vendored ngtcp2 is Native-only and must not be registered for WASM")
    endif()
    if(TARGET ofsl_ngtcp2 AND TARGET ofsl_ngtcp2_crypto_boringssl)
        return()
    endif()

    ofsl_define_private_awslc()

    set(_ofsl_ngtcp2_root "${OFSL_ROOT}/third_party/ngtcp2")
    if(NOT EXISTS "${_ofsl_ngtcp2_root}/lib/includes/ngtcp2/ngtcp2.h" OR NOT EXISTS "${_ofsl_ngtcp2_root}/cmakeconfig.h.in")
        message(FATAL_ERROR "OFSL vendored ngtcp2 source is missing under ${_ofsl_ngtcp2_root}")
    endif()

    set(_ofsl_ngtcp2_gen_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-ngtcp2")
    set(_ofsl_ngtcp2_inc_dir "${_ofsl_ngtcp2_gen_dir}/include")
    file(MAKE_DIRECTORY "${_ofsl_ngtcp2_inc_dir}/ngtcp2")

    check_include_file("arpa/inet.h"       HAVE_ARPA_INET_H)
    check_include_file("netinet/in.h"      HAVE_NETINET_IN_H)
    check_include_file("netinet/ip.h"      HAVE_NETINET_IP_H)
    check_include_file("unistd.h"          HAVE_UNISTD_H)
    check_include_file("sys/endian.h"      HAVE_SYS_ENDIAN_H)
    check_include_file("endian.h"          HAVE_ENDIAN_H)
    check_include_file("byteswap.h"        HAVE_BYTESWAP_H)
    check_include_file("asm/types.h"       HAVE_ASM_TYPES_H)
    check_include_file("linux/netlink.h"   HAVE_LINUX_NETLINK_H)
    check_include_file("linux/rtnetlink.h" HAVE_LINUX_RTNETLINK_H)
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
    check_symbol_exists(explicit_bzero "string.h" HAVE_EXPLICIT_BZERO)
    check_symbol_exists(memset_s "string.h" HAVE_MEMSET_S)
    if("${CMAKE_C_BYTE_ORDER}" STREQUAL "BIG_ENDIAN")
        set(WORDS_BIGENDIAN 1)
    endif()

    set(PACKAGE_VERSION "1.9.1")
    set(PACKAGE_VERSION_NUM "0x010901")
    configure_file("${_ofsl_ngtcp2_root}/cmakeconfig.h.in" "${_ofsl_ngtcp2_gen_dir}/config.h" @ONLY)
    configure_file("${_ofsl_ngtcp2_root}/lib/includes/ngtcp2/version.h.in" "${_ofsl_ngtcp2_inc_dir}/ngtcp2/version.h" @ONLY)
    configure_file("${_ofsl_ngtcp2_root}/lib/includes/ngtcp2/ngtcp2.h" "${_ofsl_ngtcp2_inc_dir}/ngtcp2/ngtcp2.h" COPYONLY)
    configure_file("${_ofsl_ngtcp2_root}/crypto/includes/ngtcp2/ngtcp2_crypto.h" "${_ofsl_ngtcp2_inc_dir}/ngtcp2/ngtcp2_crypto.h" COPYONLY)
    configure_file("${_ofsl_ngtcp2_root}/crypto/includes/ngtcp2/ngtcp2_crypto_boringssl.h" "${_ofsl_ngtcp2_inc_dir}/ngtcp2/ngtcp2_crypto_boringssl.h" COPYONLY)

    set(_ofsl_ngtcp2_sources
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_pkt.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_conv.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_str.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_vec.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_buf.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_conn.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_mem.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_pq.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_map.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_rob.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_ppe.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_crypto.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_err.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_range.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_acktr.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_rtb.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_frame_chain.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_strm.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_idtr.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_gaptr.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_ringbuf.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_log.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_qlog.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_cid.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_ksl.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_cc.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_bbr.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_addr.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_path.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_pv.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_pmtud.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_version.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_rst.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_window_filter.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_opl.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_balloc.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_objalloc.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_unreachable.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_transport_params.c"
        "${_ofsl_ngtcp2_root}/lib/ngtcp2_settings.c"
    )

    add_library(ofsl_ngtcp2 STATIC ${_ofsl_ngtcp2_sources})
    target_compile_definitions(ofsl_ngtcp2
        PRIVATE HAVE_CONFIG_H BUILDING_NGTCP2
        PUBLIC NGTCP2_STATICLIB
    )
    target_include_directories(ofsl_ngtcp2
        PRIVATE "${_ofsl_ngtcp2_gen_dir}" "${_ofsl_ngtcp2_root}/lib/includes"
        PUBLIC "${_ofsl_ngtcp2_inc_dir}"
    )
    _ofsl_configure_ngtcp2_target(ofsl_ngtcp2 "ofsl_ngtcp2")

    add_library(ofsl_ngtcp2_crypto_boringssl STATIC
        "${_ofsl_ngtcp2_root}/crypto/boringssl/boringssl.c"
        "${_ofsl_ngtcp2_root}/crypto/shared.c"
    )
    target_compile_definitions(ofsl_ngtcp2_crypto_boringssl
        PRIVATE HAVE_CONFIG_H BUILDING_NGTCP2
        PUBLIC NGTCP2_STATICLIB
    )
    target_include_directories(ofsl_ngtcp2_crypto_boringssl
        PRIVATE
            "${_ofsl_ngtcp2_gen_dir}"
            "${_ofsl_ngtcp2_root}/lib"
            "${_ofsl_ngtcp2_root}/lib/includes"
            "${_ofsl_ngtcp2_root}/crypto"
            "${_ofsl_ngtcp2_root}/crypto/includes"
        PUBLIC "${_ofsl_ngtcp2_inc_dir}"
    )
    target_link_libraries(ofsl_ngtcp2_crypto_boringssl PUBLIC
        ofsl_ngtcp2
        ofsl_awslc_ssl
        ofsl_awslc_crypto
    )
    _ofsl_configure_ngtcp2_target(ofsl_ngtcp2_crypto_boringssl "ofsl_ngtcp2_crypto_boringssl")
endfunction()
