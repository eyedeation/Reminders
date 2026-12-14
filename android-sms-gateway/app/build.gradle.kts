plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "uk.eyedeation.reminders.sms"
    compileSdk = 35

    defaultConfig {
        applicationId = "uk.eyedeation.reminders.sms"
        minSdk = 26          // Android 8.0 and newer
        targetSdk = 35
        // Add 1 to versionCode (and change versionName) for each new copy put on the website,
        // so phones can install it over the old one.
        versionCode = 2
        versionName = "1.1"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

// No extra libraries: only what Android itself provides.
dependencies {
}
