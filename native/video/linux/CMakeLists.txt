cmake_minimum_required(VERSION 3.16)
project(xstreaming-vulkan LANGUAGES C CXX)
set(src "${CMAKE_CURRENT_SOURCE_DIR}/../build/lsfg-vk-mit")
set(core "${src}/framegen")
file(GLOB sources "${core}/src/core/*.cpp" "${core}/src/common/*.cpp"
    "${core}/src/pool/*.cpp" "${core}/v3.1_src/shaders/*.cpp")
add_executable(lsfg-worker worker.cpp vulkan_dll.cpp ${sources}
    "${core}/src/thirdparty/volk.c" "${core}/v3.1_src/context.cpp"
    "${src}/src/extract/dll.cpp" "${src}/src/extract/extract.cpp")
target_compile_features(lsfg-worker PRIVATE cxx_std_20)
target_include_directories(lsfg-worker PRIVATE "${core}/include/thirdparty"
    "${core}/include" "${core}/v3.1_include" "${src}/include")
if(WIN32)
    target_link_libraries(lsfg-worker PRIVATE bcrypt)
    if(MSVC)
        target_compile_options(lsfg-worker PRIVATE /MP4)
    endif()
    target_compile_definitions(lsfg-worker PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS)
    target_include_directories(lsfg-worker PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/build/headers/include")
    set_target_properties(lsfg-worker PROPERTIES MSVC_RUNTIME_LIBRARY MultiThreaded
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_SOURCE_DIR}/../build/Release")
else()
    find_package(OpenSSL REQUIRED)
    target_link_libraries(lsfg-worker PRIVATE ${CMAKE_DL_LIBS} OpenSSL::Crypto)
    option(XS_DMABUF "Build an additional VA-API / Vulkan X11 presenter" OFF)
    if(XS_DMABUF)
        find_package(PkgConfig REQUIRED)
        pkg_check_modules(VA REQUIRED IMPORTED_TARGET gstreamer-va-1.0>=1.24
            gstreamer-app-1.0 gstreamer-video-1.0 libva libdrm xcb xcb-shape)
        find_program(GLSLANG glslangValidator REQUIRED)
        add_custom_command(OUTPUT nv12.h COMMAND ${GLSLANG} -V --vn convertSpv
            -o nv12.h "${CMAKE_CURRENT_SOURCE_DIR}/nv12.comp" DEPENDS nv12.comp)
        get_target_property(worker_sources lsfg-worker SOURCES)
        add_executable(lsfg-dmabuf ${worker_sources} direct.cpp nv12.h)
        target_compile_features(lsfg-dmabuf PRIVATE cxx_std_20)
        target_compile_definitions(lsfg-dmabuf PRIVATE XS_DMABUF GST_USE_UNSTABLE_API)
        target_include_directories(lsfg-dmabuf PRIVATE ${CMAKE_CURRENT_BINARY_DIR}
            $<TARGET_PROPERTY:lsfg-worker,INCLUDE_DIRECTORIES>)
        target_link_libraries(lsfg-dmabuf PRIVATE PkgConfig::VA ${CMAKE_DL_LIBS} OpenSSL::Crypto)
    endif()
endif()
