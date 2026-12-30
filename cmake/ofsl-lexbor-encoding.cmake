include_guard(GLOBAL)

set(_OFSL_LEXBOR_CMAKE_DIR "${CMAKE_CURRENT_LIST_DIR}")

# Native 与 WASM 复用唯一 third_party/lexbor-encoding 内的 lexbor v3.0.1 纯内存多字符集编解码静态目标；
# 仅向消费者暴露受控公开头文件目录，严格将内部源码目录隔离在 PRIVATE 作用域，防止内部私有头文件污染消费者。
function(ofsl_define_private_lexbor_encoding)
    if(TARGET ofsl_lexbor_encoding)
        return()
    endif()

    if(DEFINED OFSL_ROOT AND NOT "${OFSL_ROOT}" STREQUAL "")
        set(_ofsl_root "${OFSL_ROOT}")
    else()
        get_filename_component(_ofsl_root "${_OFSL_LEXBOR_CMAKE_DIR}/.." ABSOLUTE)
    endif()

    set(_ofsl_lexbor_root "${_ofsl_root}/third_party/lexbor-encoding")
    set(_ofsl_lexbor_source_root "${_ofsl_lexbor_root}/source")

    set(_ofsl_lexbor_public_headers
        lexbor/core/base.h
        lexbor/core/def.h
        lexbor/core/lexbor.h
        lexbor/core/shs.h
        lexbor/core/types.h
        lexbor/encoding/base.h
        lexbor/encoding/const.h
        lexbor/encoding/decode.h
        lexbor/encoding/encode.h
        lexbor/encoding/encoding.h
        lexbor/encoding/res.h
    )

    set(_ofsl_lexbor_sources
        "${_ofsl_lexbor_source_root}/lexbor/core/memory.c"
        "${_ofsl_lexbor_source_root}/lexbor/core/shs.c"
        "${_ofsl_lexbor_source_root}/lexbor/core/str.c"
        "${_ofsl_lexbor_source_root}/lexbor/encoding/decode.c"
        "${_ofsl_lexbor_source_root}/lexbor/encoding/encode.c"
        "${_ofsl_lexbor_source_root}/lexbor/encoding/encoding.c"
        "${_ofsl_lexbor_source_root}/lexbor/encoding/multi_res.c"
        "${_ofsl_lexbor_source_root}/lexbor/encoding/range_res.c"
        "${_ofsl_lexbor_source_root}/lexbor/encoding/res.c"
        "${_ofsl_lexbor_source_root}/lexbor/encoding/single_res.c"
    )

    set(_ofsl_lexbor_required_files
        ${_ofsl_lexbor_public_headers}
        lexbor/core/str.h
        lexbor/core/str_res.h
        lexbor/encoding/multi.h
        lexbor/encoding/range.h
        lexbor/encoding/single.h
    )
    foreach(_required_rel IN LISTS _ofsl_lexbor_required_files)
        if(NOT EXISTS "${_ofsl_lexbor_source_root}/${_required_rel}")
            message(FATAL_ERROR "OFSL vendored lexbor-encoding source is missing: ${_ofsl_lexbor_source_root}/${_required_rel}")
        endif()
    endforeach()
    foreach(_required_src IN LISTS _ofsl_lexbor_sources)
        if(NOT EXISTS "${_required_src}")
            message(FATAL_ERROR "OFSL vendored lexbor-encoding source is missing: ${_required_src}")
        endif()
    endforeach()

    # 生成仅含公开头文件的受控包含目录，禁止将 third_party/lexbor-encoding/source 暴露到 INTERFACE_INCLUDE_DIRECTORIES。
    set(_ofsl_lexbor_inc_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-lexbor-encoding/include")
    file(MAKE_DIRECTORY "${_ofsl_lexbor_inc_dir}/lexbor/core")
    file(MAKE_DIRECTORY "${_ofsl_lexbor_inc_dir}/lexbor/encoding")
    foreach(_pub_header IN LISTS _ofsl_lexbor_public_headers)
        configure_file(
            "${_ofsl_lexbor_source_root}/${_pub_header}"
            "${_ofsl_lexbor_inc_dir}/${_pub_header}"
            COPYONLY
        )
    endforeach()

    add_library(ofsl_lexbor_encoding STATIC ${_ofsl_lexbor_sources})
    target_include_directories(ofsl_lexbor_encoding
        PRIVATE
            "${_ofsl_lexbor_source_root}"
        PUBLIC
            "${_ofsl_lexbor_inc_dir}"
    )
    # 静态库及消费者均必须看到 LEXBOR_STATIC，确保 MSVC 绝不生成 __declspec(dllimport/dllexport)。
    target_compile_definitions(ofsl_lexbor_encoding
        PUBLIC
            LEXBOR_STATIC
    )
    target_compile_features(ofsl_lexbor_encoding PRIVATE c_std_99)
    set_target_properties(ofsl_lexbor_encoding PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    # 仅屏蔽上游第三方 C 源码自身编译告警，绝不削弱 OFSL 自研源码告警级别。
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_options(ofsl_lexbor_encoding PRIVATE /W0 /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_lexbor_encoding)
        endif()
    elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_lexbor_encoding PRIVATE -w)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options AND EXISTS "${_ofsl_root}/cmake/wasm.cmake")
            include("${_ofsl_root}/cmake/wasm.cmake")
        endif()
        if(COMMAND ofsl_apply_wasm_path_prefix_map_options)
            ofsl_apply_wasm_path_prefix_map_options(ofsl_lexbor_encoding)
        endif()
    endif()
endfunction()
