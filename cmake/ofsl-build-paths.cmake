include_guard(GLOBAL)

# Windows 宿主下为长构建根缩短中间路径；显式策略仍由调用方决定。
if(CMAKE_HOST_WIN32 AND CMAKE_VERSION VERSION_GREATER_EQUAL "4.2")
    if(NOT DEFINED CMAKE_INTERMEDIATE_DIR_STRATEGY)
        set(CMAKE_INTERMEDIATE_DIR_STRATEGY SHORT CACHE STRING "Windows 宿主中间文件路径策略")
    endif()
endif()
