include_guard(GLOBAL)

include(CheckIncludeFile)

# Native 与 WASM 复用唯一 third_party/zlib 1.3.1 纯内存压缩静态目标，避免引入宿主 zlib 或 POSIX gz 文件 I/O。
function(ofsl_define_private_zlib)
    if(TARGET ofsl_zlib)
        return()
    endif()
    set(_ofsl_zlib_root "${OFSL_ROOT}/third_party/zlib")
    if(NOT EXISTS "${_ofsl_zlib_root}/zlib.h" OR NOT EXISTS "${_ofsl_zlib_root}/zconf.h.cmakein")
        message(FATAL_ERROR "OFSL vendored zlib source is missing under ${_ofsl_zlib_root}")
    endif()

    set(_ofsl_zlib_gen_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-zlib")
    file(MAKE_DIRECTORY "${_ofsl_zlib_gen_dir}")

    check_include_file(unistd.h Z_HAVE_UNISTD_H)
    check_include_file(stdarg.h Z_HAVE_STDARG_H)
    configure_file(
        "${_ofsl_zlib_root}/zconf.h.cmakein"
        "${_ofsl_zlib_gen_dir}/zconf.h"
        @ONLY
    )

    set(_ofsl_zlib_sources
        "${_ofsl_zlib_root}/adler32.c"
        "${_ofsl_zlib_root}/compress.c"
        "${_ofsl_zlib_root}/crc32.c"
        "${_ofsl_zlib_root}/deflate.c"
        "${_ofsl_zlib_root}/infback.c"
        "${_ofsl_zlib_root}/inffast.c"
        "${_ofsl_zlib_root}/inflate.c"
        "${_ofsl_zlib_root}/inftrees.c"
        "${_ofsl_zlib_root}/trees.c"
        "${_ofsl_zlib_root}/uncompr.c"
        "${_ofsl_zlib_root}/zutil.c"
    )

    add_library(ofsl_zlib STATIC ${_ofsl_zlib_sources})
    target_include_directories(ofsl_zlib
        PUBLIC
            "${_ofsl_zlib_gen_dir}"
            "${_ofsl_zlib_root}"
    )
    target_compile_features(ofsl_zlib PRIVATE c_std_99)
    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        # 禁止 Emscripten 启用内置 -sUSE_ZLIB 端口，防止与 vendored ofsl_zlib 发生符号重复定义。
        foreach(_ofsl_zlib_flag_var IN ITEMS
            CMAKE_C_FLAGS
            CMAKE_CXX_FLAGS
            CMAKE_EXE_LINKER_FLAGS
            CMAKE_SHARED_LINKER_FLAGS
        )
            if(DEFINED ${_ofsl_zlib_flag_var} AND "${${_ofsl_zlib_flag_var}}" MATCHES "-s[ \t]*USE_ZLIB")
                message(FATAL_ERROR
                    "ofsl_zlib forbids Emscripten -sUSE_ZLIB in ${_ofsl_zlib_flag_var} to prevent duplicate zlib symbol definitions: ${${_ofsl_zlib_flag_var}}")
            endif()
        endforeach()
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_zlib)
    endif()
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_definitions(ofsl_zlib PRIVATE _CRT_SECURE_NO_DEPRECATE _CRT_NONSTDC_NO_DEPRECATE)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_zlib)
        endif()
    endif()
    set_target_properties(ofsl_zlib PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )
endfunction()
