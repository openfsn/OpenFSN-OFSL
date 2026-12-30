# OFSL WASM build flags shared by module-specific Emscripten targets.
#
# This file is intentionally small: module build scripts still own source lists
# and generated export lists, while this file pins the cross-module WASM ABI
# switches required by SPEC-SDK.

set(OFSL_WASM_PATH_PREFIX_MAP_OPTIONS
    # WHY：WASM 会保留源位置；映射源码、构建根与 Botan 缓存目录，避免交付物泄漏输出槽路径和配置哈希（P12）。
    -ffile-prefix-map=${CMAKE_SOURCE_DIR}=.
    -ffile-prefix-map=${CMAKE_BINARY_DIR}=.
)
if(DEFINED OFSL_BOTAN_BUILD_DIR AND NOT "${OFSL_BOTAN_BUILD_DIR}" STREQUAL "")
    list(APPEND OFSL_WASM_PATH_PREFIX_MAP_OPTIONS
        "-ffile-prefix-map=${OFSL_BOTAN_BUILD_DIR}=third_party/botan"
    )
endif()

set(OFSL_WASM_COMPILE_OPTIONS
    -fexceptions
    ${OFSL_WASM_PATH_PREFIX_MAP_OPTIONS}
)

set(OFSL_WASM_LINK_OPTIONS
    -fexceptions
    -sDISABLE_EXCEPTION_CATCHING=0
    -sWASM_BIGINT
    -sMODULARIZE=1
    -sEXPORT_ES6=1
    -sENVIRONMENT=web,worker,node
    -sALLOW_TABLE_GROWTH=1
    -sALLOW_MEMORY_GROWTH=1
    --no-entry
)

function(ofsl_apply_wasm_path_prefix_map_options target)
    target_compile_options(${target} PRIVATE ${OFSL_WASM_PATH_PREFIX_MAP_OPTIONS})
endfunction()

function(ofsl_configure_wasm_target target export_var)
    if(ARGC GREATER 2)
        set(runtime_methods "${ARGV2}")
    else()
        set(runtime_methods "HEAPU8,addFunction,removeFunction")
    endif()
    string(JOIN "," export_list ${${export_var}})
    string(LENGTH "${export_list}" _export_list_len)
    if("${target}" STREQUAL "ofsl_database_wasm" OR _export_list_len GREATER 2000)
        set(export_file "${CMAKE_CURRENT_BINARY_DIR}/${target}-exported-functions.txt")
        string(REPLACE ";" "\n" export_file_content "${${export_var}}")
        file(GENERATE OUTPUT "${export_file}" CONTENT "${export_file_content}\n")
        set(export_link_option "-sEXPORTED_FUNCTIONS=@${export_file}")
        set_property(TARGET ${target} APPEND PROPERTY LINK_DEPENDS "${export_file}")
    else()
        set(export_link_option "-sEXPORTED_FUNCTIONS=[${export_list}]")
    endif()
    target_compile_features(${target} PRIVATE cxx_std_20)
    target_compile_options(${target} PRIVATE ${OFSL_WASM_COMPILE_OPTIONS})
    target_link_options(${target} PRIVATE
        ${OFSL_WASM_LINK_OPTIONS}
        "-sEXPORTED_RUNTIME_METHODS=${runtime_methods}"
        "${export_link_option}"
    )
endfunction()
