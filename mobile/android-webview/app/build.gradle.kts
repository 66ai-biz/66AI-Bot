import java.util.Properties

plugins {
    id("com.android.application")
}

val ksPath = providers.gradleProperty("KEYSTORE_PATH").orNull
val ksPass = providers.gradleProperty("KEYSTORE_PASS").orNull

android {
    namespace = "com.ai66.bot"
    compileSdk = 36
    buildToolsVersion = "34.0.0"

    defaultConfig {
        applicationId = "com.ai66.bot.mobile"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "0.2.25"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        checkReleaseBuilds = false
    }

    signingConfigs {
        if (ksPath != null && ksPass != null && file(ksPath).isFile) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = ksPass
                keyAlias = "66ai"
                keyPassword = ksPass
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (signingConfigs.findByName("release") != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }
}
