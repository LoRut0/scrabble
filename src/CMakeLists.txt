cmake_minimum_required(VERSION 3.14)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

project(userver-service CXX)

list(APPEND CMAKE_MODULE_PATH "${CMAKE_CURRENT_SOURCE_DIR}")
message(STATUS "CMAKE_MODULE_PATH = ${CMAKE_MODULE_PATH}")

find_path(UTF8CPP_INCLUDE_DIR utf8.h PATH_SUFFIXES utf8cpp REQUIRED)

option(USERVER_FEATURE_TESTSUITE "Enable functional tests via testsuite" ON)
find_package(
    userver
    COMPONENTS core sqlite
    REQUIRED
)
# userver enables the compilation database in the parent scope even with -D...=OFF.
set(CMAKE_EXPORT_COMPILE_COMMANDS "$CACHE{CMAKE_EXPORT_COMPILE_COMMANDS}")
find_package(sodium REQUIRED)
add_subdirectory(dictionary)

add_executable(${PROJECT_NAME}
    main.cpp
    game/Field.cpp
    game/ScrabbleGame.cpp
    api/Cors.cpp
    api/board_templates.cpp
    api/custom_dictionaries.cpp
    api/field_json.cpp
    api/game_profiles.cpp
    api/http.cpp
    api/profile.cpp
    api/sqlite.cpp
    api/websocket.cpp
    session/GameRoom.cpp
    session/GameStorage.cpp
    session/PlayerSession.cpp
)
target_link_libraries(${PROJECT_NAME}
    scrabble_dictionary
    userver::core
    userver::sqlite
    sodium
)
target_include_directories(${PROJECT_NAME} PRIVATE
    ${CMAKE_MODULE_PATH}
    ${UTF8CPP_INCLUDE_DIR}
)

option(ENABLE_ASAN "Build userver-service with AddressSanitizer" OFF)
if(ENABLE_ASAN)
    target_compile_options(${PROJECT_NAME} PRIVATE -fsanitize=address -fno-omit-frame-pointer -g)
    target_link_options(${PROJECT_NAME} PRIVATE -fsanitize=address)
endif()

option(BUILD_GAME_TESTS "Build standalone game rule tests" ${USERVER_FEATURE_TESTSUITE})
if(BUILD_GAME_TESTS OR USERVER_FEATURE_TESTSUITE)
    enable_testing()
endif()

if(BUILD_GAME_TESTS)
    add_executable(game_test
        ../tests/game_test.cpp
        game/Field.cpp
        game/ScrabbleGame.cpp
    )
    target_include_directories(game_test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR} ${UTF8CPP_INCLUDE_DIR})
    target_link_libraries(game_test PRIVATE userver::core)
    add_test(NAME game_test COMMAND game_test)
endif()

if(USERVER_FEATURE_TESTSUITE)
    userver_testsuite_add(
        SERVICE_TARGET ${PROJECT_NAME}
        WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}/../tests
        PYTEST_ARGS
            # pytest clears its base directory. Keep CTest logs outside it.
            --basetemp=${CMAKE_CURRENT_BINARY_DIR}/Testing/Temporary/pytest
            -o cache_dir=${CMAKE_CURRENT_BINARY_DIR}/.pytest_cache
            --service-config=${CMAKE_CURRENT_SOURCE_DIR}/../static_config.yaml
            --service-binary=${CMAKE_CURRENT_BINARY_DIR}/${PROJECT_NAME}
            --service-shutdown-timeout=10
    )
endif()
