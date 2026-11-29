plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Version comes from the release tag (android-v0.2.0 → 0.2.0), passed in by the workflow. Local builds: 0.0.0.
val triadVersion = (findProperty("triadVersion") as String?)?.takeIf { it.isNotBlank() } ?: "0.0.0"
val triadCode = triadVersion.split('.').map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
    .let { p -> (p.getOrElse(0) { 0 } * 10000 + p.getOrElse(1) { 0 } * 100 + p.getOrElse(2) { 0 }).coerceAtLeast(1) }

// Release signing: a keystore from the TRIAD_KEYSTORE* environment variables (the workflow fills them from repository secrets).
// Without one, releases are signed with the debug key so the build still works (but updates then need an uninstall first).
val keystorePath = System.getenv("TRIAD_KEYSTORE")?.takeIf { it.isNotBlank() && file(it).exists() }

// Discord status: built only when Discord's Social SDK is in app/libs (it isn't stored in the repo in plain form, see the workflow).
val discordAar = file("libs/discord_partner_sdk.aar")
val withDiscord = discordAar.exists()

android {
    namespace = "dev.you.triad"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.you.triad"
        minSdk = 26
        targetSdk = 35
        versionCode = triadCode
        versionName = triadVersion
    }

    signingConfigs {
        create("triad") {
            if (keystorePath != null) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("TRIAD_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("TRIAD_KEY_ALIAS")?.takeIf { it.isNotBlank() } ?: "triad"
                keyPassword = System.getenv("TRIAD_KEY_PASSWORD")?.takeIf { it.isNotBlank() } ?: System.getenv("TRIAD_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (keystorePath != null) signingConfigs.getByName("triad") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    kotlinOptions {
        jvmTarget = "1.8"
    }

    if (withDiscord) {
        buildFeatures { prefab = true }
        externalNativeBuild { cmake { path = file("src/main/cpp/CMakeLists.txt"); version = "3.22.1" } }
        ndkVersion = "27.2.12479018"                       // Discord's library is built with NDK 27
        defaultConfig { ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") } }
    }
    sourceSets["main"].java.srcDir(if (withDiscord) "src/discord/java" else "src/nodiscord/java")

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
    if (withDiscord) {
        implementation(files("libs/discord_partner_sdk.aar"))
        implementation("androidx.browser:browser:1.8.0")
    }
}
