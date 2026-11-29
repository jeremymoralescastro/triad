# Discord status for the Android app: a small bridge from Kotlin (DiscordBridge.kt) to Discord's Social SDK (C++).
# Only built when android/app/libs/discord_partner_sdk.aar is present (see app/build.gradle.kts).
cmake_minimum_required(VERSION 3.22.1)
project(triad_discord LANGUAGES CXX)

find_package(discord_partner_sdk REQUIRED CONFIG)

add_library(triad_discord SHARED triad_discord.cpp)
target_compile_features(triad_discord PRIVATE cxx_std_20)
target_link_libraries(triad_discord discord_partner_sdk::discord_partner_sdk log)
