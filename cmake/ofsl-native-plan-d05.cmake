# @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1a-async-stream-protocol
# Linux D05 database 隔离宿主与探针目标注册（从 ofsl-native-plan.cmake 拆分，确保单文件 <= 32 KB）。
include_guard(GLOBAL)

function(ofsl_add_linux_d05_targets id linkage target_name)
    if(CMAKE_SYSTEM_NAME STREQUAL "Linux"
        AND CMAKE_SYSTEM_PROCESSOR MATCHES "^(x86_64|AMD64)$"
        AND "${id}" STREQUAL "database"
        AND "${linkage}" STREQUAL "shared"
        AND NOT OFSL_DATABASE_ENABLE_MARIADB
        AND TARGET ${target_name}
        AND NOT OFSL_NATIVE_FACTS_MODE)
        set(_d05_guest_target ofsl_linux_d05_guest_bootstrap)
        set(_d05_host_target ofsl_linux_d05_host)
        if(TARGET ${_d05_guest_target} OR TARGET ${_d05_host_target})
            message(FATAL_ERROR "Linux D05 product target 名称冲突")
        endif()
        add_executable(${_d05_guest_target} EXCLUDE_FROM_ALL
            "${OFSL_ROOT}/cpp/host/linux/d05_guest_bootstrap.cpp"
        )
        target_compile_features(${_d05_guest_target} PRIVATE cxx_std_20)
        target_compile_definitions(${_d05_guest_target} PRIVATE _GNU_SOURCE)
        ofsl_apply_hardening_options(${_d05_guest_target})
        ofsl_set_output_dirs(${_d05_guest_target} "${OFSL_NATIVE_OUTPUT_ROOT}/${id}")
        set_target_properties(${_d05_guest_target} PROPERTIES OUTPUT_NAME "ofsl-linux-d05-guest-bootstrap")

        set(_d05_test_guest_target ofsl_linux_d05_guest_test_bootstrap)
        if(TARGET ${_d05_test_guest_target})
            message(FATAL_ERROR "Linux D05 test-only Guest target 名称冲突")
        endif()
        # 独立输出的 test-only Guest 只供正式安全 runner，product Guest 不定义该宏。
        add_executable(${_d05_test_guest_target} EXCLUDE_FROM_ALL
            "${OFSL_ROOT}/cpp/host/linux/d05_guest_bootstrap.cpp"
        )
        target_compile_features(${_d05_test_guest_target} PRIVATE cxx_std_20)
        target_compile_definitions(${_d05_test_guest_target} PRIVATE _GNU_SOURCE OFSL_LINUX_D05_TEST_GUEST=1)
        ofsl_apply_hardening_options(${_d05_test_guest_target})
        ofsl_set_output_dirs(${_d05_test_guest_target} "${OFSL_NATIVE_OUTPUT_ROOT}/${id}/d05-test-only")
        set_target_properties(${_d05_test_guest_target} PROPERTIES OUTPUT_NAME "ofsl-linux-d05-guest-test-bootstrap")

        foreach(_d05_probe workload_client sibling_probe)
            set(_d05_probe_target "ofsl_linux_d05_${_d05_probe}")
            if(TARGET ${_d05_probe_target})
                message(FATAL_ERROR "Linux D05 test-only target 名称冲突：${_d05_probe_target}")
            endif()
            add_executable(${_d05_probe_target} EXCLUDE_FROM_ALL
                "${OFSL_ROOT}/tests/runtime/linux-d05/${_d05_probe}.cpp")
            target_compile_features(${_d05_probe_target} PRIVATE cxx_std_20)
            target_compile_definitions(${_d05_probe_target} PRIVATE _GNU_SOURCE)
            target_include_directories(${_d05_probe_target} PRIVATE "${OFSL_ROOT}")
            ofsl_apply_hardening_options(${_d05_probe_target})
            ofsl_set_output_dirs(${_d05_probe_target} "${OFSL_NATIVE_OUTPUT_ROOT}/${id}/d05-test-only")
            set_target_properties(${_d05_probe_target} PROPERTIES OUTPUT_NAME "${_d05_probe}")
        endforeach()

        # H 复用现有 database OBJECT 闭包；私有 G 仍不依赖 OFSL。
        get_target_property(_d05_database_object_target ${target_name} OFSL_NATIVE_HARNESS_OBJECT_TARGET)
        if(NOT _d05_database_object_target)
            message(FATAL_ERROR "Linux D05 Host 缺少 database native OBJECT target")
        endif()
        if(NOT TARGET "${_d05_database_object_target}")
            message(FATAL_ERROR "Linux D05 Host 的 database native OBJECT target 不存在")
        endif()
        get_target_property(_d05_database_object_type "${_d05_database_object_target}" TYPE)
        if(NOT _d05_database_object_type STREQUAL "OBJECT_LIBRARY")
            message(FATAL_ERROR "Linux D05 Host 的 database native target 不是 OBJECT library")
        endif()
        add_executable(${_d05_host_target}
            "${OFSL_ROOT}/cpp/host/linux/d05_host_entry.cpp"
        )
        target_compile_features(${_d05_host_target} PRIVATE cxx_std_20)
        target_compile_definitions(${_d05_host_target} PRIVATE _GNU_SOURCE)
        target_include_directories(${_d05_host_target} PRIVATE "${OFSL_ROOT}/cpp/runtime")
        ofsl_apply_module_sdk_includes(${_d05_host_target} database)
        ofsl_apply_hardening_options(${_d05_host_target})
        target_link_libraries(${_d05_host_target} PRIVATE "${_d05_database_object_target}")
        ofsl_set_output_dirs(${_d05_host_target} "${OFSL_NATIVE_OUTPUT_ROOT}/${id}")
        set_target_properties(${_d05_host_target} PROPERTIES
            OUTPUT_NAME "ofsl-linux-d05-host"
        )
        add_dependencies(${_d05_host_target} ${_d05_guest_target})

        set(_d05_vfs_probe_target ofsl_linux_d05_vfs_nocreate_probe)
        if(TARGET ${_d05_vfs_probe_target})
            message(FATAL_ERROR "Linux D05 test-only VFS probe target 名称冲突")
        endif()
        # 受控 test-only VFS/nocreate 探针：复用同一 database OBJECT 闭包，不进入默认交付。
        add_executable(${_d05_vfs_probe_target} EXCLUDE_FROM_ALL
            "${OFSL_ROOT}/tests/runtime/linux-d05/vfs_nocreate_probe.cpp"
        )
        target_compile_features(${_d05_vfs_probe_target} PRIVATE cxx_std_20)
        target_compile_definitions(${_d05_vfs_probe_target} PRIVATE _GNU_SOURCE)
        target_include_directories(${_d05_vfs_probe_target} PRIVATE
            "${OFSL_ROOT}"
            "${OFSL_ROOT}/cpp/runtime"
            "${OFSL_ROOT}/cpp/c_api"
        )
        ofsl_apply_module_sdk_includes(${_d05_vfs_probe_target} database)
        ofsl_apply_hardening_options(${_d05_vfs_probe_target})
        target_link_libraries(${_d05_vfs_probe_target} PRIVATE
            "${_d05_database_object_target}"
            ofsl_sqlite
            soci_sqlite3
        )
        ofsl_set_output_dirs(${_d05_vfs_probe_target} "${OFSL_NATIVE_OUTPUT_ROOT}/${id}/d05-test-only")
        set_target_properties(${_d05_vfs_probe_target} PROPERTIES OUTPUT_NAME "vfs_nocreate_probe")
    endif()
endfunction()
