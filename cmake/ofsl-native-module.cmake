include("${OFSL_ROOT}/cmake/ofsl-native-plan.cmake")

function(ofsl_collect_module_platform_libraries module_name out_var)
    ofsl_resolve_module_family("${module_name}" _module_family)
    ofsl_reject_module_family_pal_declaration(${module_name} "${_module_family}")
    set(_platform_libraries "")
    set(_pal_lane native)
    if(OFSL_TARGET_WASM OR EMSCRIPTEN)
        set(_pal_lane wasm)
    endif()
    ofsl_collect_module_pal_declaration(${module_name} ${_pal_lane} _module_pal_sources _module_pal_system_libraries)
    if(NOT "${_pal_lane}" STREQUAL "wasm")
        list(APPEND _platform_libraries ${_module_pal_system_libraries})
    endif()
    if(NOT OFSL_TARGET_WASM AND NOT EMSCRIPTEN
        AND WIN32 AND "${_module_family}" STREQUAL "network" AND NOT OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION)
        list(APPEND _platform_libraries ws2_32)
        if("${module_name}" STREQUAL "network_http")
            list(APPEND _platform_libraries winhttp)
        endif()
    endif()
    if(NOT OFSL_TARGET_WASM AND NOT EMSCRIPTEN AND OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION
        AND "${_module_family}" STREQUAL "network")
        ofsl_collect_network_native_provider_targets(${module_name} _network_provider_targets)
        list(APPEND _platform_libraries ${_network_provider_targets})
    endif()
    set(${out_var} ${_platform_libraries} PARENT_SCOPE)
endfunction()

function(ofsl_attach_network_native_runtime target)
    if(TARGET ofsl_network_native_runtime)
        add_custom_command(TARGET ${target} POST_BUILD
            COMMAND "${CMAKE_COMMAND}" -E copy_if_different
                "$<TARGET_FILE:ofsl_network_native_runtime>"
                "$<TARGET_FILE_DIR:${target}>"
        )
    endif()
endfunction()

function(ofsl_attach_network_native_fixture target)
    if(WIN32)
        target_link_libraries(${target} PRIVATE ws2_32)
    endif()
    ofsl_attach_network_native_runtime(${target})
endfunction()

function(ofsl_add_network_authorization_native_test)
    set(_authorization_http_target "${OFSL_NATIVE_UNIT_network_http_TARGET}")
    set(_authorization_server_target "${OFSL_NATIVE_UNIT_network_server_TARGET}")
    if(NOT OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION
        OR NOT TARGET "${_authorization_http_target}"
        OR NOT TARGET "${_authorization_server_target}")
        return()
    endif()
    set(_authorization_main "${OFSL_ROOT}/tests/network_authorization/native/cpp_main.cpp")
    if(NOT EXISTS "${_authorization_main}")
        message(FATAL_ERROR "OFSL Network authorization native harness is missing: ${_authorization_main}")
    endif()
    add_executable(network_authorization_c_api "${_authorization_main}")
    set(_authorization_targets ${_authorization_http_target} ${_authorization_server_target})
    list(REMOVE_DUPLICATES _authorization_targets)
    target_link_libraries(network_authorization_c_api PRIVATE ${_authorization_targets})
    target_include_directories(network_authorization_c_api PRIVATE
        "${OFSL_ROOT}/cpp/c_api"
        "${OFSL_ROOT}/cpp/runtime"
    )
    ofsl_apply_module_includes(network_authorization_c_api network_http)
    ofsl_apply_hardening_options(network_authorization_c_api)
    if(WIN32)
        target_link_libraries(network_authorization_c_api PRIVATE ws2_32)
    endif()
    ofsl_set_output_dirs(network_authorization_c_api "${OFSL_NATIVE_OUTPUT_ROOT}/network_authorization")
    ofsl_attach_network_native_runtime(network_authorization_c_api)
    if(WIN32)
        foreach(_authorization_target IN LISTS _authorization_targets)
            get_target_property(_authorization_type ${_authorization_target} TYPE)
            if(_authorization_type STREQUAL "SHARED_LIBRARY")
                add_custom_command(TARGET network_authorization_c_api POST_BUILD
                    COMMAND "${CMAKE_COMMAND}" -E copy_if_different
                        "$<TARGET_FILE:${_authorization_target}>" "$<TARGET_FILE_DIR:network_authorization_c_api>"
                    VERBATIM)
            endif()
        endforeach()
    endif()
endfunction()
function(ofsl_register_native_export_inputs module_name out_def)
    set(_idl_path "${OFSL_ROOT}/ofsl/idl/${module_name}/${module_name}.json")
    set(_exports_def "${OFSL_GENERATED_OUTPUT_ROOT}/cpp/${module_name}/ofsn_${module_name}.def")
    set(_module_header "${OFSL_OUTPUT_BASE_ROOT}/cpp/c_api/ofsn_${module_name}.h")
    set(_runtime_headers
        "${OFSL_ROOT}/cpp/runtime/ofsn_alloc.h"
        "${OFSL_ROOT}/cpp/runtime/ofsn_abi.h"
        "${OFSL_ROOT}/cpp/runtime/ofsn_authority.h"
        "${OFSL_ROOT}/cpp/runtime/ofsn_context.h"
        "${OFSL_ROOT}/cpp/runtime/ofsn_policy.h"
        "${OFSL_ROOT}/cpp/runtime/ofsn_random.h"
        "${OFSL_ROOT}/cpp/runtime/ofsn_security_limits.h"
        "${OFSL_ROOT}/cpp/runtime/ofsn_status.h"
    )
    set(_export_inputs "${_idl_path}" "${_exports_def}" ${_runtime_headers})
    if(NOT "${module_name}" STREQUAL "foundation")
        list(APPEND _export_inputs "${_module_header}")
    endif()
    foreach(_input IN LISTS _export_inputs)
        if(NOT EXISTS "${_input}")
            message(FATAL_ERROR "OFSL ${module_name}: generated native export input is missing: ${_input}")
        endif()
    endforeach()
    # WHY：IDL 或 C 头变更必须促使 CMake 重配，避免链接继续引用上次的 DEF 快照。
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${_export_inputs})
    set(${out_def} "${_exports_def}" PARENT_SCOPE)
endfunction()

function(ofsl_attach_native_export_surface target module_name)
    ofsl_register_native_export_inputs(${module_name} _exports_def)
    if(WIN32 AND NOT EMSCRIPTEN)
        target_sources(${target} PRIVATE "${_exports_def}")
        set_target_properties(${target} PROPERTIES WINDOWS_EXPORT_ALL_SYMBOLS OFF)
    endif()
endfunction()
function(ofsl_collect_ofstd_memory_sources out_var)
    ofsl_collect_module_core_sources(memory_buffer _ofstd_memory_core_sources)
    set(_ofstd_memory_sources
        "${OFSL_GENERATED_OUTPUT_ROOT}/cpp/memory_buffer/memory_buffer_c_api.cpp"
        ${_ofstd_memory_core_sources}
        "${OFSL_GENERATED_OUTPUT_ROOT}/cpp_sdk/memory_buffer/MemoryBuffer.cpp"
    )
    foreach(_source IN LISTS _ofstd_memory_sources)
        if(NOT EXISTS "${_source}" AND NOT OFSL_NATIVE_FACTS_MODE)
            message(FATAL_ERROR "OFSTD MemoryBuffer SDK dependency is missing: ${_source}")
        endif()
    endforeach()
    set(${out_var} ${_ofstd_memory_sources} PARENT_SCOPE)
endfunction()

function(ofsl_collect_ofstd_binary_sources out_var)
    set(_ofstd_binary_sources
        "${OFSL_ROOT}/cpp/core/binary/binary_core.cpp"
    )
    foreach(_source IN LISTS _ofstd_binary_sources)
        if(NOT EXISTS "${_source}")
            message(FATAL_ERROR "OFSTD Binary Core dependency is missing: ${_source}")
        endif()
    endforeach()
    set(${out_var} ${_ofstd_binary_sources} PARENT_SCOPE)
endfunction()

include("${OFSL_ROOT}/cmake/ofsl-wasm-module.cmake")

function(ofsl_add_wasm_foundation)
    set(_foundation_output_dir "${OFSL_GENERATED_OUTPUT_ROOT}/wasm/foundation")
    include("${OFSL_GENERATED_OUTPUT_ROOT}/wasm/foundation/exports.cmake")
    include("${OFSL_ROOT}/cmake/wasm.cmake")
    add_executable(ofsl_foundation_wasm
        "${OFSL_ROOT}/cpp/runtime/ofsn_runtime.cpp"
    )
    target_include_directories(ofsl_foundation_wasm PRIVATE "${OFSL_ROOT}/cpp/runtime")
    ofsl_use_generated_status_error_table(ofsl_foundation_wasm)
    ofsl_configure_wasm_target(ofsl_foundation_wasm OFSL_FOUNDATION_WASM_EXPORTS)
    set_target_properties(ofsl_foundation_wasm PROPERTIES
        OUTPUT_NAME "foundation"
        SUFFIX ".js"
        RUNTIME_OUTPUT_DIRECTORY "${_foundation_output_dir}"
    )
endfunction()

function(ofsl_add_native_module module_name sdk_surface)
    foreach(_kind IN ITEMS cpp_sdk_static cpp_test resource_test typed_test demo)
        ofsl_native_unit_auxiliary_target(${module_name} ${_kind} _module_${_kind}_target)
    endforeach()
    ofsl_collect_cpp_sdk_manifest_sources(${module_name} ${sdk_surface} _sdk_cpp_sources)
    set(_native_output_dir "${OFSL_NATIVE_OUTPUT_ROOT}/${module_name}")
    if(TARGET ofsl_runtime)
        # WHY：package-first consumer 只接收 canonical build/native 资产，不能依赖 CMake binary dir。
        ofsl_set_output_dirs(ofsl_runtime "${OFSL_NATIVE_OUTPUT_ROOT}/runtime")
    endif()
    ofsl_resolve_module_family(${module_name} _module_family)
    set(_module_is_network FALSE)
    if("${_module_family}" STREQUAL "network")
        set(_module_is_network TRUE)
    endif()
    set(_module_core_target "${OFSL_NATIVE_UNIT_${module_name}_TARGET}")
    if(NOT TARGET ${_module_core_target})
        message(FATAL_ERROR "Native unit 缺少完整预检库计划：${module_name}")
    endif()
    get_target_property(_module_core_type ${_module_core_target} TYPE)

    get_target_property(_module_harness_objects ${_module_core_target} OFSL_NATIVE_HARNESS_OBJECT_TARGET)
    if(_module_is_network)
        set(_module_sdk_target ${_module_core_target})
        if(_module_harness_objects)
            set(_module_sdk_target ${_module_harness_objects})
        endif()
    else()
        # WHY：非 Network 模块保持既有 producer 预编译 C++ SDK 交付形态。
        add_library(${_module_cpp_sdk_static_target} STATIC
            ${_sdk_cpp_sources}
        )
        target_link_libraries(${_module_cpp_sdk_static_target} PUBLIC ${_module_core_target})
        ofsl_apply_module_sdk_includes(${_module_cpp_sdk_static_target} ${module_name})
        ofsl_apply_hardening_options(${_module_cpp_sdk_static_target})
        set_target_properties(${_module_cpp_sdk_static_target} PROPERTIES
            OUTPUT_NAME "${_module_cpp_sdk_static_target}"
        )
        ofsl_set_output_dirs(${_module_cpp_sdk_static_target} "${_native_output_dir}")
        set(_module_sdk_target ${_module_cpp_sdk_static_target})
    endif()
    foreach(_kind IN ITEMS cpp_test resource_test typed_test demo)
        set(_module_${_kind}_link_target ${_module_sdk_target})
        ofsl_native_harness_uses_private_objects(${module_name} ${_kind} _private)
        if(_module_harness_objects AND _private)
            set(_module_${_kind}_link_target ${_module_harness_objects})
        endif()
    endforeach()

    set(_generated_matrix_main "${OFSL_GENERATED_OUTPUT_ROOT}/cpp_sdk/${module_name}/MatrixMain.cpp")
    set(_legacy_matrix_main "${OFSL_ROOT}/tests/${module_name}/native/cpp_main.cpp")
    if("${module_name}" STREQUAL "logger" AND _module_core_type STREQUAL "SHARED_LIBRARY")
        # 原 focused harness 调用私有 sink，仅显式 static lane 可见；shared consumer 只用公开 SDK。
        if(NOT EXISTS "${_generated_matrix_main}")
            message(FATAL_ERROR "logger shared consumer 缺少生成 MatrixMain.cpp")
        endif()
        set(_matrix_main "${_generated_matrix_main}")
    elseif(EXISTS "${_legacy_matrix_main}")
        set(_matrix_main "${_legacy_matrix_main}")
    elseif(EXISTS "${_generated_matrix_main}")
        set(_matrix_main "${_generated_matrix_main}")
    else()
        set(_matrix_main "")
    endif()
    if(NOT "${_matrix_main}" STREQUAL "")
        add_executable(${_module_cpp_test_target}
            "${_matrix_main}"
        )
        target_link_libraries(${_module_cpp_test_target} PRIVATE ${_module_cpp_test_link_target})
        target_include_directories(${_module_cpp_test_target} PRIVATE "${OFSL_ROOT}/tests/framework/native")
        if("${module_name}" STREQUAL "network_http")
            # WHY：HTTP Native fixture 仅通过私有测试观测头核对同一共享 runtime DLL 的 lease，并接入 libcurl CURLU 差分校验。
            target_include_directories(${_module_cpp_test_target} PRIVATE "${OFSL_ROOT}/cpp/pal/network")
            if(TARGET ofsl_network_libcurl)
                target_link_libraries(${_module_cpp_test_target} PRIVATE ofsl_network_libcurl)
                target_compile_definitions(${_module_cpp_test_target} PRIVATE OFSL_HTTP_TEST_HAS_LIBCURL=1)
            endif()
        endif()
        if("${module_name}" STREQUAL "network_server")
            # WHY：统一单事件循环服务端全协议端到端测试需要私有测试钩子与 libcurl HTTP/1.1 + HTTP/2 + HTTP/3 客户端能力。
            target_include_directories(${_module_cpp_test_target} PRIVATE "${OFSL_ROOT}/cpp/pal/network")
            if(TARGET ofsl_network_libcurl)
                target_link_libraries(${_module_cpp_test_target} PRIVATE ofsl_network_libcurl)
                target_compile_definitions(${_module_cpp_test_target} PRIVATE OFSL_SERVER_TEST_HAS_LIBCURL=1)
            endif()
        endif()
        if("${module_name}" STREQUAL "database")
            target_include_directories(${_module_cpp_test_target} PRIVATE "${OFSL_ROOT}/cpp/runtime")
            target_sources(${_module_cpp_test_target} PRIVATE
                "${OFSL_ROOT}/tests/database/native/soci_g0_preflight.cpp"
            )
            target_link_libraries(${_module_cpp_test_target} PRIVATE soci_sqlite3)
            if(OFSL_DATABASE_ENABLE_MARIADB AND TARGET soci_mysql AND TARGET ofsl_mariadb)
                target_compile_definitions(${_module_cpp_test_target} PRIVATE OFSL_DATABASE_ENABLE_MARIADB=1)
                target_link_libraries(${_module_cpp_test_target} PRIVATE soci_mysql ofsl_mariadb)
                add_custom_command(TARGET ${_module_cpp_test_target} POST_BUILD
                    COMMAND "${CMAKE_COMMAND}" -E copy_if_different
                        "$<TARGET_FILE:libmariadb>"
                        "$<TARGET_FILE_DIR:${_module_cpp_test_target}>"
                    VERBATIM)
            endif()
            if(WIN32)
                target_sources(${_module_cpp_test_target} PRIVATE
                    "${OFSL_ROOT}/tests/database/native/trusted_native_host_probe.cpp"
                )
                target_link_libraries(${_module_cpp_test_target} PRIVATE userenv)
            endif()
            target_compile_definitions(${_module_cpp_test_target} PRIVATE OFSL_DATABASE_PROJECT_ROOT="${OFSL_ROOT}")
            if(_module_harness_objects)
                # 同一测试进程中的 SDK 与私有 Runtime 必须引用同一批 Core 对象。
                target_sources(${_module_cpp_test_target} PRIVATE ${_sdk_cpp_sources})
            endif()
            if(OFSL_DATABASE_ENABLE_MARIADB AND TARGET soci_mysql AND TARGET ofsl_mariadb
                AND TARGET "${OFSL_NATIVE_database_shared_TARGET}"
                AND EXISTS "${OFSL_ROOT}/tests/database/native/mariadb_g4_probe.cpp")
                set(_mariadb_g4_target ofsl_database_mariadb_g4_test)
                add_executable(${_mariadb_g4_target}
                    "${OFSL_ROOT}/tests/database/native/mariadb_g4_probe.cpp"
                )
                set(_mariadb_g4_link_target "${OFSL_NATIVE_database_shared_TARGET}")
                target_link_libraries(${_mariadb_g4_target} PRIVATE
                    ${_mariadb_g4_link_target}
                    soci_mysql
                    ofsl_mariadb
                )
                target_sources(${_mariadb_g4_target} PRIVATE ${_sdk_cpp_sources})
                target_compile_definitions(${_mariadb_g4_target} PRIVATE OFSL_DATABASE_ENABLE_MARIADB=1)
                target_include_directories(${_mariadb_g4_target} PRIVATE "${OFSL_ROOT}/cpp/runtime")
                ofsl_apply_module_sdk_includes(${_mariadb_g4_target} ${module_name})
                ofsl_apply_hardening_options(${_mariadb_g4_target})
                set_target_properties(${_mariadb_g4_target} PROPERTIES OUTPUT_NAME "database_mariadb_g4_test")
                if(CMAKE_SYSTEM_NAME STREQUAL "Linux" AND CMAKE_SYSTEM_PROCESSOR STREQUAL "x86_64")
                    # WHY：G4 probe、database shared 与 Connector/C 共址，运行时从候选目录解析其私有库。
                    set_target_properties(${_mariadb_g4_target} PROPERTIES
                        BUILD_WITH_INSTALL_RPATH TRUE
                        INSTALL_RPATH_USE_LINK_PATH FALSE
                        INSTALL_RPATH "$ORIGIN"
                    )
                endif()
                ofsl_set_output_dirs(${_mariadb_g4_target} "${_native_output_dir}")
                add_custom_command(TARGET ${_mariadb_g4_target} POST_BUILD
                    COMMAND "${CMAKE_COMMAND}" -E copy_if_different
                        "$<TARGET_FILE:${_mariadb_g4_link_target}>"
                        "$<TARGET_FILE_DIR:${_mariadb_g4_target}>"
                    COMMAND "${CMAKE_COMMAND}" -E copy_if_different
                        "$<TARGET_FILE:libmariadb>"
                        "$<TARGET_FILE_DIR:${_mariadb_g4_target}>"
                    VERBATIM)
            endif()
        endif()
        ofsl_apply_network_capability_harness_compile_definition(${_module_cpp_test_target} ${module_name})
        ofsl_apply_module_sdk_includes(${_module_cpp_test_target} ${module_name})
        ofsl_apply_hardening_options(${_module_cpp_test_target})
        set_target_properties(${_module_cpp_test_target} PROPERTIES OUTPUT_NAME "${module_name}_cpp_test")
        ofsl_set_output_dirs(${_module_cpp_test_target} "${_native_output_dir}")
        if(_module_is_network)
            ofsl_attach_network_native_fixture(${_module_cpp_test_target})
        endif()
    endif()

    if(EXISTS "${OFSL_ROOT}/tests/${module_name}/native/resource_sdk_smoke.cpp")
        add_executable(${_module_resource_test_target}
            "${OFSL_ROOT}/tests/${module_name}/native/resource_sdk_smoke.cpp"
        )
        target_link_libraries(${_module_resource_test_target} PRIVATE ${_module_resource_test_link_target})
        ofsl_apply_network_capability_harness_compile_definition(${_module_resource_test_target} ${module_name})
        ofsl_apply_module_sdk_includes(${_module_resource_test_target} ${module_name})
        ofsl_apply_hardening_options(${_module_resource_test_target})
        set_target_properties(${_module_resource_test_target} PROPERTIES OUTPUT_NAME "${module_name}_resource_test")
        ofsl_set_output_dirs(${_module_resource_test_target} "${_native_output_dir}")
        if(_module_is_network)
            ofsl_attach_network_native_fixture(${_module_resource_test_target})
        endif()
    endif()

    if(EXISTS "${OFSL_ROOT}/tests/${module_name}/native/typed_sdk_smoke.cpp")
        add_executable(${_module_typed_test_target}
            "${OFSL_ROOT}/tests/${module_name}/native/typed_sdk_smoke.cpp"
        )
        target_link_libraries(${_module_typed_test_target} PRIVATE ${_module_typed_test_link_target})
        ofsl_apply_network_capability_harness_compile_definition(${_module_typed_test_target} ${module_name})
        ofsl_apply_module_sdk_includes(${_module_typed_test_target} ${module_name})
        ofsl_apply_hardening_options(${_module_typed_test_target})
        set_target_properties(${_module_typed_test_target} PROPERTIES OUTPUT_NAME "${module_name}_typed_test")
        ofsl_set_output_dirs(${_module_typed_test_target} "${_native_output_dir}")
        if(_module_is_network)
            ofsl_attach_network_native_fixture(${_module_typed_test_target})
        endif()
    endif()

    # 模块专属 demo 优先；crypto_primitives 保留 legacy cpp_roundtrip.cpp 兼容路径。
    set(_demo_main "${OFSL_ROOT}/examples/offline-smoke/demo/cpp/${module_name}_roundtrip.cpp")
    if(NOT EXISTS "${_demo_main}" AND "${module_name}" STREQUAL "crypto_primitives")
        set(_demo_main "${OFSL_ROOT}/examples/offline-smoke/demo/cpp/cpp_roundtrip.cpp")
    endif()
    if(EXISTS "${_demo_main}")
        add_executable(${_module_demo_target}
            "${_demo_main}"
        )
        target_link_libraries(${_module_demo_target} PRIVATE ${_module_demo_link_target})
        ofsl_apply_module_sdk_includes(${_module_demo_target} ${module_name})
        ofsl_apply_hardening_options(${_module_demo_target})
        set_target_properties(${_module_demo_target} PROPERTIES OUTPUT_NAME "${_module_demo_target}")
        ofsl_set_output_dirs(${_module_demo_target} "${_native_output_dir}")
    endif()
    if(WIN32 AND _module_core_type STREQUAL "SHARED_LIBRARY")
        foreach(_suffix IN ITEMS cpp_test resource_test typed_test demo)
            if(_module_harness_objects AND "${_module_${_suffix}_link_target}" STREQUAL "${_module_harness_objects}")
                continue()
            endif()
            if(TARGET ofsl_${module_name}_${_suffix})
                add_custom_command(TARGET ofsl_${module_name}_${_suffix} POST_BUILD
                    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "$<TARGET_FILE:${_module_core_target}>" "$<TARGET_FILE_DIR:ofsl_${module_name}_${_suffix}>"
                    VERBATIM)
            endif()
        endforeach()
    endif()

endfunction()

function(ofsl_add_crypto_baseline_native_test)
    set(_crypto_baseline_units crypto_primitives crypto_symmetric crypto_asymmetric crypto_stream)
    foreach(_unit IN LISTS _crypto_baseline_units)
        if(NOT TARGET "${OFSL_NATIVE_UNIT_${_unit}_TARGET}")
            return()
        endif()
    endforeach()
    set(_baseline_main "${OFSL_ROOT}/tests/crypto/native/cpp_main.cpp")
    if(NOT EXISTS "${_baseline_main}")
        return()
    endif()
    set(_baseline_sources "${_baseline_main}")
    foreach(_unit IN LISTS _crypto_baseline_units)
        ofsl_collect_module_core_sources(${_unit} _unit_core)
        ofsl_collect_module_family_sources(${_unit} _unit_family)
        list(APPEND _baseline_sources
            "${OFSL_GENERATED_OUTPUT_ROOT}/cpp/${_unit}/${_unit}_c_api.cpp"
            ${_unit_core}
            ${_unit_family}
        )
    endforeach()
    ofsl_collect_ofstd_binary_sources(_ofstd_binary_sources)
    list(APPEND _baseline_sources ${_ofstd_binary_sources})
    list(REMOVE_DUPLICATES _baseline_sources)
    add_executable(ofsl_crypto_baseline_test ${_baseline_sources})
    target_link_libraries(ofsl_crypto_baseline_test PRIVATE ofsl_runtime ofsl_botan)
    target_include_directories(ofsl_crypto_baseline_test PRIVATE
        "${OFSL_ROOT}/cpp/c_api"
        "${OFSL_ROOT}/cpp/runtime"
    )
    foreach(_unit IN LISTS _crypto_baseline_units)
        ofsl_apply_module_sdk_includes(ofsl_crypto_baseline_test ${_unit})
    endforeach()
    ofsl_use_generated_status_error_table(ofsl_crypto_baseline_test)
    ofsl_apply_hardening_options(ofsl_crypto_baseline_test)
    set_target_properties(ofsl_crypto_baseline_test PROPERTIES OUTPUT_NAME "crypto_primitives_baseline_test")
    ofsl_set_output_dirs(ofsl_crypto_baseline_test "${OFSL_NATIVE_OUTPUT_ROOT}/crypto_primitives")
endfunction()

function(ofsl_add_native_foundation)
    # foundation 的真实实现由相同 Native 库计划建立。
endfunction()
