# Theme My GNOME's Qt integration: a platform theme (QT_QPA_PLATFORMTHEME=thememygnome) and the flat style it asks
# for, built for one Qt version at a time: cmake -B build-qt6 -DQT_MAJOR=6 && cmake --build build-qt6
# The platform theme uses Qt's private API, tied to the exact Qt version: Theme My GNOME rebuilds it when Qt changes.
cmake_minimum_required(VERSION 3.16)
project(theme_my_gnome_qt LANGUAGES CXX)

set(QT_MAJOR 6 CACHE STRING "The Qt major version to build for: 5 or 6")
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(CMAKE_CXX_VISIBILITY_PRESET hidden)

if(QT_MAJOR EQUAL 6)
    find_package(Qt6 REQUIRED COMPONENTS Core Gui Widgets DBus)
    # Qt 6.10 and later ask for private modules by name.
    find_package(Qt6 QUIET COMPONENTS GuiPrivate)
    set(QT_GUI_PRIVATE Qt6::GuiPrivate)
else()
    find_package(Qt5 REQUIRED COMPONENTS Core Gui Widgets DBus ThemeSupport)
    set(QT_GUI_PRIVATE Qt5::ThemeSupport)
endif()

add_library(scheme_file STATIC scheme_file/scheme_file.cpp)
target_link_libraries(scheme_file PUBLIC Qt${QT_MAJOR}::Gui)

add_library(thememygnome MODULE platform_theme/platform_theme.cpp platform_theme/plugin.cpp)
if(QT_MAJOR EQUAL 6)
    target_sources(thememygnome PRIVATE symbolic_icon_engine/symbolic_icon_engine.cpp)
endif()
target_link_libraries(thememygnome PRIVATE scheme_file Qt${QT_MAJOR}::Widgets Qt${QT_MAJOR}::DBus ${QT_GUI_PRIVATE} ${CMAKE_DL_LIBS})
if(QT_MAJOR EQUAL 5)
    target_include_directories(thememygnome PRIVATE ${Qt5Gui_PRIVATE_INCLUDE_DIRS} ${Qt5ThemeSupport_PRIVATE_INCLUDE_DIRS})
endif()
set_target_properties(thememygnome PROPERTIES LIBRARY_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/plugins/platformthemes)

add_library(thememygnome-style MODULE flat_style/flat_style.cpp flat_style/plugin.cpp)
target_link_libraries(thememygnome-style PRIVATE scheme_file Qt${QT_MAJOR}::Widgets)
set_target_properties(thememygnome-style PROPERTIES LIBRARY_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/plugins/styles)

# The title bar of Qt 6 apps on Wayland (QT_WAYLAND_DECORATION=thememygnome), when Qt's Wayland headers are here.
if(QT_MAJOR EQUAL 6)
    find_package(Qt6 QUIET COMPONENTS WaylandClient)
    find_package(Qt6 QUIET COMPONENTS WaylandClientPrivate)
    if(TARGET Qt6::WaylandClientPrivate)
        add_library(thememygnome-decoration MODULE decoration/decoration.cpp decoration/plugin.cpp)
        target_link_libraries(thememygnome-decoration PRIVATE scheme_file Qt6::Gui Qt6::GuiPrivate Qt6::WaylandClientPrivate)
        set_target_properties(thememygnome-decoration PROPERTIES LIBRARY_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/plugins/wayland-decoration-client)
    endif()
endif()
