# @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1a-async-stream-protocol
# OFSL 模块编译硬化、包含路径、SDK 清单解析与 Native Network Provider 锁校验辅助（从 ofsl-module.cmake 拆分以控制单文件体积 <= 32 KB）。
include_guard(GLOBAL)

include(CheckCXXCompilerFlag)

# FIX-16：对 OFSL 自有 C/C++ 目标施加编译器与链接器硬化旗标；严禁施加于 WASM/Emscripten 或 third_party 目标。
function(ofsl_apply_hardening_options target)
    if(OFSL_TARGET_WASM OR EMSCRIPTEN OR NOT TARGET "${target}")
        return()
    endif()
    get_target_property(_ofsl_hardening_applied "${target}" OFSL_HARDENING_APPLIED)
    if(_ofsl_hardening_applied)
        return()
    endif()
    get_target_property(_ofsl_target_type "${target}" TYPE)
    if("${_ofsl_target_type}" STREQUAL "INTERFACE_LIBRARY" OR "${_ofsl_target_type}" STREQUAL "UTILITY")
        return()
    endif()
    set_target_properties("${target}" PROPERTIES OFSL_HARDENING_APPLIED TRUE)
    if(MSVC)
        # /sdl 仅施加于 OFSL 自有目标；/guard:cf 在非 Debug 下启用以避免与 /ZI 冲突。
        target_compile_options("${target}" PRIVATE
            /GS
            /sdl
            "$<$<NOT:$<CONFIG:Debug>>:/guard:cf>"
        )
        if("${_ofsl_target_type}" STREQUAL "SHARED_LIBRARY"
            OR "${_ofsl_target_type}" STREQUAL "MODULE_LIBRARY"
            OR "${_ofsl_target_type}" STREQUAL "EXECUTABLE")
            target_link_options("${target}" PRIVATE
                /DYNAMICBASE
                /NXCOMPAT
                "$<$<NOT:$<CONFIG:Debug>>:/guard:cf>"
                # 0xA00 = LOAD_LIBRARY_SEARCH_APPLICATION_DIR (0x200) | LOAD_LIBRARY_SEARCH_SYSTEM32 (0x800)：
                # 阻断 CWD 与 PATH DLL 劫持，同时允许加载应用同级目录的 OFSL 自研 DLL。
                /DEPENDENTLOADFLAG:0xA00
            )
        endif()
    elseif(UNIX AND NOT APPLE)
        # Linux GCC / Clang 硬化旗标与 DT_RUNPATH（--enable-new-dtags）隔离。
        target_compile_options("${target}" PRIVATE
            -fstack-protector-strong
            -fstack-clash-protection
            -D_GLIBCXX_ASSERTIONS
            -Werror=format-security
            -fPIC
            "$<$<NOT:$<CONFIG:Debug>>:-D_FORTIFY_SOURCE=2>"
        )
        if("${_ofsl_target_type}" STREQUAL "SHARED_LIBRARY"
            OR "${_ofsl_target_type}" STREQUAL "MODULE_LIBRARY"
            OR "${_ofsl_target_type}" STREQUAL "EXECUTABLE")
            target_link_options("${target}" PRIVATE
                "-Wl,-z,relro,-z,now"
                "-Wl,--enable-new-dtags"
            )
        endif()
    endif()
endfunction()

function(ofsl_apply_msvc_reproducible target)
    if(NOT MSVC OR EMSCRIPTEN)
        return()
    endif()
    get_target_property(_ofsl_target_type ${target} TYPE)
    file(TO_NATIVE_PATH "${OFSL_ROOT}" _ofsl_msvc_trim_root)
    target_compile_options(${target} PRIVATE /Brepro /experimental:deterministic "/pathmap:${_ofsl_msvc_trim_root}=.")
    if("${_ofsl_target_type}" STREQUAL "STATIC_LIBRARY")
        set_property(TARGET ${target} APPEND PROPERTY STATIC_LIBRARY_OPTIONS "/Brepro")
    elseif("${_ofsl_target_type}" STREQUAL "SHARED_LIBRARY" OR "${_ofsl_target_type}" STREQUAL "MODULE_LIBRARY" OR "${_ofsl_target_type}" STREQUAL "EXECUTABLE")
        target_link_options(${target} PRIVATE /Brepro)
    endif()
endfunction()

function(ofsl_apply_math_strict_fp target module_name)
    if(NOT "${module_name}" STREQUAL "math")
        return()
    endif()
    if(MSVC)
        target_compile_options(${target} PRIVATE /fp:strict)
        return()
    endif()
    if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
        check_cxx_compiler_flag("-frounding-math" OFSL_HAS_FROUNDING_MATH)
        check_cxx_compiler_flag("-ffp-contract=off" OFSL_HAS_FFP_CONTRACT_OFF)
        if(OFSL_HAS_FROUNDING_MATH)
            target_compile_options(${target} PRIVATE -frounding-math)
        endif()
        if(OFSL_HAS_FFP_CONTRACT_OFF)
            target_compile_options(${target} PRIVATE -ffp-contract=off)
        endif()
    endif()
endfunction()

function(ofsl_apply_module_includes target module_name)
    target_compile_features(${target} PRIVATE cxx_std_20)
    if(MSVC)
        target_compile_options(${target} PRIVATE /utf-8 /EHsc)
    endif()
    ofsl_apply_msvc_reproducible(${target})
    ofsl_apply_hardening_options(${target})
    target_include_directories(${target}
        PRIVATE
            "${OFSL_OUTPUT_BASE_ROOT}/cpp/c_api"
            "${OFSL_ROOT}/cpp/c_api"
            "${OFSL_ROOT}/cpp/runtime"
            "${OFSL_ROOT}/cpp/core/${module_name}"
    )
    if("${module_name}" STREQUAL "collections" OR "${module_name}" STREQUAL "synchronization" OR "${module_name}" STREQUAL "execution")
        # MemoryBuffer.cpp 需 ofstd 头
        target_include_directories(${target}
            PRIVATE
                "${OFSL_ROOT}/cpp/core/memory_buffer"
                "${OFSL_GENERATED_OUTPUT_ROOT}/cpp_sdk/memory_buffer"
                "${OFSL_ROOT}/cpp/core/ofstd"
        )
    endif()
    if("${module_name}" STREQUAL "storage"
        OR "${module_name}" STREQUAL "crypto_symmetric"
        OR "${module_name}" STREQUAL "crypto_asymmetric"
        OR "${module_name}" STREQUAL "crypto_otp"
        OR "${module_name}" STREQUAL "crypto_jose")
        # WHY：上述单元复用 cpp/core/crypto_primitives/crypto_primitives.hpp（受 DAG 白名单约束），避免第二套 Botan 包装。
        target_include_directories(${target}
            PRIVATE
                "${OFSL_ROOT}/cpp/core/crypto_primitives"
        )
    endif()
    if("${module_name}" STREQUAL "config"
        OR "${module_name}" STREQUAL "collections_concurrent"
        OR "${module_name}" STREQUAL "crypto_jose")
        target_include_directories(${target}
            PRIVATE
                "${OFSL_ROOT}/cpp/core/json"
        )
    endif()
    if("${module_name}" STREQUAL "filesystem_meta" OR "${module_name}" STREQUAL "filesystem_glob")
        target_include_directories(${target}
            PRIVATE
                "${OFSL_ROOT}/cpp/core/filesystem_io"
        )
    endif()
    if("${module_name}" STREQUAL "format_html" OR "${module_name}" STREQUAL "app_shell")
        target_include_directories(${target}
            PRIVATE
                "${OFSL_ROOT}/cpp/core/html_sanitizer"
        )
    endif()
    ofsl_apply_math_strict_fp(${target} ${module_name})
endfunction()

function(ofsl_apply_module_sdk_includes target module_name)
    ofsl_apply_module_includes(${target} ${module_name})
    target_include_directories(${target}
        PRIVATE
            "${OFSL_GENERATED_OUTPUT_ROOT}/cpp_sdk/${module_name}"
            "${OFSL_ROOT}/cpp/core/ofstd"
    )
    foreach(_ofsl_sdk_dependency_module IN LISTS OFSL_SDK_DEPENDENCY_MODULES)
        target_include_directories(${target}
            PRIVATE
                "${OFSL_GENERATED_OUTPUT_ROOT}/cpp_sdk/${_ofsl_sdk_dependency_module}"
        )
    endforeach()
    if("${module_name}" MATCHES "^network_" AND NOT "${module_name}" STREQUAL "network_capability")
        # WHY：各独立 Network package 的 SDK 类型来自 capability，单 unit 构建也必须包含其已生成公开头。
        target_include_directories(${target} PRIVATE "${OFSL_GENERATED_OUTPUT_ROOT}/cpp_sdk/network_capability")
    endif()
endfunction()

function(ofsl_module_crypto_backend out_var module_name)
    if("${module_name}" MATCHES "^crypto_(primitives|symmetric|asymmetric|stream|gm|pqc|x509|otp|jose)$"
        OR "${module_name}" STREQUAL "storage"
        OR "${module_name}" STREQUAL "device_identity"
        OR "${module_name}" STREQUAL "device_biometrics"
        OR "${module_name}" STREQUAL "hardware_keystore")
        if(NOT TARGET ofsl_botan AND NOT OFSL_NATIVE_FACTS_MODE)
            message(FATAL_ERROR "OFSL module ${module_name} requires vendored Botan target ofsl_botan")
        endif()
        set(${out_var} ofsl_botan PARENT_SCOPE)
    else()
        set(${out_var} "" PARENT_SCOPE)
    endif()
endfunction()

function(ofsl_set_output_dirs target output_dir)
    set_target_properties(${target} PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${output_dir}"
        LIBRARY_OUTPUT_DIRECTORY "${output_dir}"
        ARCHIVE_OUTPUT_DIRECTORY "${output_dir}"
    )
    foreach(config Debug Release RelWithDebInfo MinSizeRel)
        string(TOUPPER "${config}" config_upper)
        set_target_properties(${target} PROPERTIES
            "RUNTIME_OUTPUT_DIRECTORY_${config_upper}" "${output_dir}"
            "LIBRARY_OUTPUT_DIRECTORY_${config_upper}" "${output_dir}"
            "ARCHIVE_OUTPUT_DIRECTORY_${config_upper}" "${output_dir}"
        )
    endforeach()
endfunction()

function(ofsl_module_title_case module_name out_var)
    string(SUBSTRING "${module_name}" 0 1 _first)
    string(TOUPPER "${_first}" _first)
    string(LENGTH "${module_name}" _len)
    if(_len GREATER 1)
        math(EXPR _rest_len "${_len} - 1")
        string(SUBSTRING "${module_name}" 1 ${_rest_len} _rest)
    else()
        set(_rest "")
    endif()
    set(${out_var} "${_first}${_rest}" PARENT_SCOPE)
endfunction()

function(ofsl_collect_cpp_sdk_manifest_sources module_name sdk_surface out_var)
    set(_sdk_dir "${OFSL_GENERATED_OUTPUT_ROOT}/cpp_sdk/${module_name}")
    set(_manifest_path "${_sdk_dir}/${sdk_surface}.sources.json")
    if(NOT EXISTS "${_manifest_path}" OR IS_SYMLINK "${_manifest_path}")
        message(FATAL_ERROR "OFSL module ${module_name}: C++ SDK source manifest is missing or linked: ${_manifest_path}")
    endif()
    file(SIZE "${_manifest_path}" _manifest_size)
    if(_manifest_size GREATER_EQUAL 40000)
        message(FATAL_ERROR "OFSL module ${module_name}: C++ SDK source manifest must be smaller than 40000 bytes")
    endif()
    file(READ "${_manifest_path}" _manifest_json)
    foreach(_identity_field format module surface)
        string(JSON _identity_value ERROR_VARIABLE _identity_error GET "${_manifest_json}" "${_identity_field}")
        if(NOT "${_identity_error}" STREQUAL "NOTFOUND")
            message(FATAL_ERROR "OFSL module ${module_name}: invalid C++ SDK source manifest field ${_identity_field}")
        endif()
        set("_identity_${_identity_field}" "${_identity_value}")
    endforeach()
    if(NOT "${_identity_format}" STREQUAL "ofsl.cpp-sdk-sources.v1"
        OR NOT "${_identity_module}" STREQUAL "${module_name}"
        OR NOT "${_identity_surface}" STREQUAL "${sdk_surface}")
        message(FATAL_ERROR "OFSL module ${module_name}: C++ SDK source manifest identity mismatch")
    endif()

    string(JSON _source_count ERROR_VARIABLE _source_count_error LENGTH "${_manifest_json}" sources)
    if(NOT "${_source_count_error}" STREQUAL "NOTFOUND" OR _source_count LESS 1)
        message(FATAL_ERROR "OFSL module ${module_name}: C++ SDK source manifest sources must be a non-empty array")
    endif()
    math(EXPR _source_last "${_source_count} - 1")
    set(_source_names "")
    set(_source_paths "")
    foreach(_source_index RANGE 0 ${_source_last})
        string(JSON _source_name ERROR_VARIABLE _source_error GET "${_manifest_json}" sources ${_source_index})
        if(NOT "${_source_error}" STREQUAL "NOTFOUND")
            message(FATAL_ERROR "OFSL module ${module_name}: invalid C++ SDK source manifest entry ${_source_index}")
        endif()
        if(_source_index EQUAL 0)
            if(NOT "${_source_name}" STREQUAL "${sdk_surface}.cpp")
                message(FATAL_ERROR "OFSL module ${module_name}: first C++ SDK source must be ${sdk_surface}.cpp")
            endif()
        elseif(NOT "${_source_name}" MATCHES "^${sdk_surface}\\.part-[0-9][0-9][0-9]\\.cpp$")
            message(FATAL_ERROR "OFSL module ${module_name}: non-canonical C++ SDK source ${_source_name}")
        endif()
        list(FIND _source_names "${_source_name}" _duplicate_source)
        if(NOT _duplicate_source EQUAL -1)
            message(FATAL_ERROR "OFSL module ${module_name}: duplicate C++ SDK source ${_source_name}")
        endif()
        list(APPEND _source_names "${_source_name}")
        set(_source_path "${_sdk_dir}/${_source_name}")
        if(NOT EXISTS "${_source_path}" OR IS_SYMLINK "${_source_path}" OR IS_DIRECTORY "${_source_path}")
            message(FATAL_ERROR "OFSL module ${module_name}: C++ SDK source is missing or not a regular file: ${_source_name}")
        endif()
        file(SIZE "${_source_path}" _source_size)
        if(_source_size GREATER_EQUAL 40000)
            message(FATAL_ERROR "OFSL module ${module_name}: C++ SDK source exceeds 40000 bytes: ${_source_name}=${_source_size}")
        endif()
        list(APPEND _source_paths "${_source_path}")
    endforeach()

    string(JSON _support_count ERROR_VARIABLE _support_count_error LENGTH "${_manifest_json}" privateSupport)
    if(NOT "${_support_count_error}" STREQUAL "NOTFOUND")
        message(FATAL_ERROR "OFSL module ${module_name}: C++ SDK privateSupport must be an array")
    endif()
    set(_support_names "")
    if(_support_count GREATER 0)
        math(EXPR _support_last "${_support_count} - 1")
        foreach(_support_index RANGE 0 ${_support_last})
            string(JSON _support_name ERROR_VARIABLE _support_error GET "${_manifest_json}" privateSupport ${_support_index})
            if(NOT "${_support_error}" STREQUAL "NOTFOUND"
                OR NOT "${_support_name}" MATCHES "^${sdk_surface}\\.support(\\.hpp|\\.part-[0-9][0-9][0-9]\\.inc)$")
                message(FATAL_ERROR "OFSL module ${module_name}: invalid C++ SDK private support entry ${_support_index}")
            endif()
            list(FIND _support_names "${_support_name}" _duplicate_support)
            if(NOT _duplicate_support EQUAL -1)
                message(FATAL_ERROR "OFSL module ${module_name}: duplicate C++ SDK private support ${_support_name}")
            endif()
            list(APPEND _support_names "${_support_name}")
            set(_support_path "${_sdk_dir}/${_support_name}")
            if(NOT EXISTS "${_support_path}" OR IS_SYMLINK "${_support_path}" OR IS_DIRECTORY "${_support_path}")
                message(FATAL_ERROR "OFSL module ${module_name}: C++ SDK private support is missing or not a regular file: ${_support_name}")
            endif()
            file(SIZE "${_support_path}" _support_size)
            if(_support_size GREATER_EQUAL 40000)
                message(FATAL_ERROR "OFSL module ${module_name}: C++ SDK private support exceeds 40000 bytes: ${_support_name}=${_support_size}")
            endif()
        endforeach()
    endif()

    # WHY：只枚举 canonical part 命名空间来拒绝 stale 文件，编译顺序仍完全来自 manifest。
    foreach(_part_index RANGE 0 999)
        if(_part_index LESS 10)
            set(_part_suffix "00${_part_index}")
        elseif(_part_index LESS 100)
            set(_part_suffix "0${_part_index}")
        else()
            set(_part_suffix "${_part_index}")
        endif()
        foreach(_candidate_name "${sdk_surface}.part-${_part_suffix}.cpp" "${sdk_surface}.support.part-${_part_suffix}.inc")
            if(EXISTS "${_sdk_dir}/${_candidate_name}")
                list(FIND _source_names "${_candidate_name}" _candidate_source_index)
                list(FIND _support_names "${_candidate_name}" _candidate_support_index)
                if(_candidate_source_index EQUAL -1 AND _candidate_support_index EQUAL -1)
                    message(FATAL_ERROR "OFSL module ${module_name}: stale C++ SDK part is not declared by manifest: ${_candidate_name}")
                endif()
            endif()
        endforeach()
    endforeach()
    if(EXISTS "${_sdk_dir}/${sdk_surface}.support.hpp")
        list(FIND _support_names "${sdk_surface}.support.hpp" _support_umbrella_index)
        if(_support_umbrella_index EQUAL -1)
            message(FATAL_ERROR "OFSL module ${module_name}: stale C++ SDK support umbrella is not declared by manifest")
        endif()
    endif()
    set(${out_var} ${_source_paths} PARENT_SCOPE)
endfunction()

function(ofsl_network_provider_lock_value dependency_id field_name out_var)
    set(_lock_path "${OFSL_ROOT}/third_party/network-provider-dependencies.json")
    if(NOT EXISTS "${_lock_path}")
        message(FATAL_ERROR "OFSL Native Network Provider lock is missing: ${_lock_path}")
    endif()
    file(READ "${_lock_path}" _lock_json)
    string(JSON _lock_schema ERROR_VARIABLE _lock_schema_error GET "${_lock_json}" schema)
    if(NOT "${_lock_schema_error}" STREQUAL "NOTFOUND"
        OR NOT "${_lock_schema}" STREQUAL "ofsl.network-native-provider.dependencies@1")
        message(FATAL_ERROR "OFSL Native Network Provider lock schema is missing or invalid: ${_lock_path}")
    endif()
    string(JSON _lock_value ERROR_VARIABLE _lock_value_error
        GET "${_lock_json}" dependencies "${dependency_id}" "${field_name}")
    if(NOT "${_lock_value_error}" STREQUAL "NOTFOUND")
        message(FATAL_ERROR "OFSL Native Network Provider lock lacks ${dependency_id}.${field_name}: ${_lock_path}")
    endif()
    set(${out_var} "${_lock_value}" PARENT_SCOPE)
endfunction()

function(ofsl_validate_network_provider_dependency dependency_id)
    set(_lock_path "${OFSL_ROOT}/third_party/network-provider-dependencies.json")
    file(READ "${_lock_path}" _lock_json)
    ofsl_network_provider_lock_value("${dependency_id}" "id" _dependency_id)
    if(NOT "${_dependency_id}" STREQUAL "${dependency_id}")
        message(FATAL_ERROR "OFSL Native Network Provider lock id mismatch: requested=${dependency_id}; locked=${_dependency_id}")
    endif()
    foreach(_field IN ITEMS version sourceUrl licenseSpdx noticeFile vendorMarker cmakeTarget staticLink)
        ofsl_network_provider_lock_value("${dependency_id}" "${_field}" "_dependency_${_field}")
    endforeach()
    string(JSON _sha256_type ERROR_VARIABLE _sha256_type_error TYPE "${_lock_json}" dependencies "${dependency_id}" sourceSha256)
    string(JSON _commit_type ERROR_VARIABLE _commit_type_error TYPE "${_lock_json}" dependencies "${dependency_id}" commit)
    set(_provenance_field "")
    if("${_sha256_type_error}" STREQUAL "NOTFOUND" AND "${_sha256_type}" STREQUAL "STRING")
        set(_provenance_field "sourceSha256")
    elseif("${_commit_type_error}" STREQUAL "NOTFOUND" AND "${_commit_type}" STREQUAL "STRING")
        set(_provenance_field "commit")
    else()
        message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} lock must declare sourceSha256 or commit")
    endif()
    ofsl_network_provider_lock_value("${dependency_id}" "${_provenance_field}" "_dependency_${_provenance_field}")
    if(NOT DEFINED OFSL_NETWORK_PROVIDER_VENDOR_ROOT)
        set(OFSL_NETWORK_PROVIDER_VENDOR_ROOT "${OFSL_ROOT}/third_party")
    endif()
    set(_marker_path "${OFSL_NETWORK_PROVIDER_VENDOR_ROOT}/${_dependency_vendorMarker}")
    if(NOT EXISTS "${_marker_path}" OR IS_SYMLINK "${_marker_path}")
        message(FATAL_ERROR
            "OFSL Native Network Provider ${dependency_id} vendor marker is missing or linked; "
            "source=${_dependency_sourceUrl}; provenance=${_provenance_field}; "
            "license=${_dependency_licenseSpdx}; marker=${_marker_path}; target=${_dependency_cmakeTarget}")
    endif()
    file(READ "${_marker_path}" _marker_json)
    foreach(_marker_field IN ITEMS id version sourceUrl ${_provenance_field} licenseSpdx noticeFile cmakeTarget staticLink)
        set(_expected_variable "_dependency_${_marker_field}")
        set(_expected_value "${${_expected_variable}}")
        string(JSON _marker_value ERROR_VARIABLE _marker_value_error
            GET "${_marker_json}" "${_marker_field}")
        if(NOT "${_marker_value_error}" STREQUAL "NOTFOUND"
            OR NOT "${_marker_value}" STREQUAL "${_expected_value}")
            message(FATAL_ERROR
                "OFSL Native Network Provider ${dependency_id} marker mismatch for ${_marker_field}; "
                "source=${_dependency_sourceUrl}; provenance=${_provenance_field}; "
                "license=${_dependency_licenseSpdx}; marker=${_marker_path}; target=${_dependency_cmakeTarget}")
        endif()
    endforeach()
    string(JSON _patch_path_type ERROR_VARIABLE _patch_path_type_error
        TYPE "${_lock_json}" dependencies "${dependency_id}" patchPath)
    string(JSON _patch_sha256_type ERROR_VARIABLE _patch_sha256_type_error
        TYPE "${_lock_json}" dependencies "${dependency_id}" patchSha256)
    string(JSON _marker_patch_path_type ERROR_VARIABLE _marker_patch_path_type_error
        TYPE "${_marker_json}" patchPath)
    string(JSON _marker_patch_sha256_type ERROR_VARIABLE _marker_patch_sha256_type_error
        TYPE "${_marker_json}" patchSha256)
    if(NOT "${_patch_path_type_error}" STREQUAL "NOTFOUND"
        OR NOT "${_patch_sha256_type_error}" STREQUAL "NOTFOUND")
        message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} local patch provenance is incomplete")
    endif()
    if(NOT "${_marker_patch_path_type_error}" STREQUAL "NOTFOUND"
        OR NOT "${_marker_patch_sha256_type_error}" STREQUAL "NOTFOUND")
        message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} marker local patch provenance is incomplete")
    endif()
    if("${_patch_path_type}" STREQUAL "NULL" AND "${_patch_sha256_type}" STREQUAL "NULL")
        if(NOT "${_marker_patch_path_type}" STREQUAL "NULL"
            OR NOT "${_marker_patch_sha256_type}" STREQUAL "NULL")
            message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} marker has undeclared local patch provenance")
        endif()
    elseif("${_patch_path_type}" STREQUAL "STRING" AND "${_patch_sha256_type}" STREQUAL "STRING")
        if(NOT "${_marker_patch_path_type}" STREQUAL "STRING"
            OR NOT "${_marker_patch_sha256_type}" STREQUAL "STRING")
            message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} marker local patch provenance mismatch")
        endif()
        string(JSON _patch_path GET "${_lock_json}" dependencies "${dependency_id}" patchPath)
        string(JSON _patch_sha256 GET "${_lock_json}" dependencies "${dependency_id}" patchSha256)
        string(LENGTH "${_patch_sha256}" _patch_sha256_length)
        if(NOT "${_patch_path}" MATCHES "^third_party/[a-z0-9_-]+/patches/[a-z0-9._-]+\\.patch$"
            OR NOT _patch_sha256_length EQUAL 64
            OR NOT "${_patch_sha256}" MATCHES "^[0-9a-f]+$")
            message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} local patch provenance is invalid")
        endif()
        set(_patch_file "${OFSL_ROOT}/${_patch_path}")
        if(NOT EXISTS "${_patch_file}" OR IS_SYMLINK "${_patch_file}")
            message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} local patch is missing or linked: ${_patch_file}")
        endif()
        file(SHA256 "${_patch_file}" _actual_patch_sha256)
        if(NOT "${_actual_patch_sha256}" STREQUAL "${_patch_sha256}")
            message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} local patch hash mismatch: ${_patch_file}")
        endif()
        string(JSON _marker_patch_path GET "${_marker_json}" patchPath)
        string(JSON _marker_patch_sha256 GET "${_marker_json}" patchSha256)
        if(NOT "${_marker_patch_path}" STREQUAL "${_patch_path}"
            OR NOT "${_marker_patch_sha256}" STREQUAL "${_patch_sha256}")
            message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} marker local patch provenance mismatch")
        endif()
    else()
        message(FATAL_ERROR "OFSL Native Network Provider ${dependency_id} local patch provenance must declare both fields as null or string")
    endif()
    get_filename_component(_vendor_relative_dir "${_dependency_vendorMarker}" DIRECTORY)
    if("${_vendor_relative_dir}" STREQUAL "")
        message(FATAL_ERROR
            "OFSL Native Network Provider ${dependency_id} marker has no vendor directory; "
            "source=${_dependency_sourceUrl}; sha256=${_dependency_sourceSha256}; "
            "license=${_dependency_licenseSpdx}; marker=${_marker_path}; target=${_dependency_cmakeTarget}")
    endif()
    set(_vendor_source_dir "${OFSL_NETWORK_PROVIDER_VENDOR_ROOT}/${_vendor_relative_dir}")
    if(NOT EXISTS "${_vendor_source_dir}" OR IS_SYMLINK "${_vendor_source_dir}")
        message(FATAL_ERROR
            "OFSL Native Network Provider ${dependency_id} vendor source is missing or linked; "
            "source=${_dependency_sourceUrl}; sha256=${_dependency_sourceSha256}; "
            "license=${_dependency_licenseSpdx}; marker=${_marker_path}; target=${_dependency_cmakeTarget}")
    endif()
    set(${dependency_id}_TARGET "${_dependency_cmakeTarget}" PARENT_SCOPE)
    set(${dependency_id}_SOURCE_DIR "${_vendor_source_dir}" PARENT_SCOPE)
endfunction()
