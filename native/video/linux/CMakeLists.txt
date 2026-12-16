cmake_minimum_required(VERSION 3.16)
project(xstreaming-vulkan LANGUAGES C CXX)
set(src "${CMAKE_CURRENT_SOURCE_DIR}/../build/lsfg-vk-mit")
set(core "${src}/framegen")
file(GLOB sources "${core}/src/core/*.cpp" "${core}/src/common/*.cpp"
    "${core}/src/pool/*.cpp" "${core}/v3.1_src/shaders/*.cpp")
add_executable(lsfg-worker worker.cpp ${sources}
    "${core}/src/thirdparty/volk.c" "${core}/v3.1_src/context.cpp"
    "${src}/src/extract/dll.cpp" "${src}/src/extract/extract.cpp")
target_compile_features(lsfg-worker PRIVATE cxx_std_20)
target_include_directories(lsfg-worker PRIVATE "${core}/include/thirdparty"
    "${core}/include" "${core}/v3.1_include" "${src}/include")
if(WIN32)
    if(MSVC)
        target_compile_options(lsfg-worker PRIVATE /MP4)
    endif()
    target_compile_definitions(lsfg-worker PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS)
    target_include_directories(lsfg-worker PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/build/headers/include")
    set_target_properties(lsfg-worker PROPERTIES MSVC_RUNTIME_LIBRARY MultiThreaded
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_SOURCE_DIR}/../build/Release")
else()
    target_link_libraries(lsfg-worker PRIVATE ${CMAKE_DL_LIBS})
endif()
