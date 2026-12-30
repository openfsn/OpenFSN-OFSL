# 第三方依赖调度入口；新增依赖时由各自目录的 CMakeLists.txt 负责构建。
if(OFSL_ENABLE_BOTAN AND OFSL_CONFIGURE_BOTAN)
    add_subdirectory(
        "${CMAKE_CURRENT_LIST_DIR}/botan"
        "${CMAKE_CURRENT_BINARY_DIR}/botan-cmake"
    )
    set(OFSL_BOTAN_BUILD_DIR "${OFSL_BOTAN_BUILD_DIR}" PARENT_SCOPE)
endif()
