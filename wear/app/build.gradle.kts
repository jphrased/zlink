plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The watch app MUST share the phone app's applicationId and signing key, or Google Play
// services won't pass messages between them. CI points this at the phone build's keystore
// (android/app/debug.keystore after `expo prebuild`).
val keystorePath = (findProperty("zlinkKeystore") as String?) ?: "../../android/app/debug.keystore"

android {
    namespace = "com.jay.zlink.wear"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.jay.zlink"
        minSdk = 30 // Wear OS 3+ (Galaxy Watch4 and newer)
        targetSdk = 34
        // CI passes -PzlinkBuild=<build number>: the in-app updater compares it with the release manifest.
        // Must only ever go up (Android refuses downgrades). Local builds stay at 10.
        versionCode = ((findProperty("zlinkBuild") as String?)?.toIntOrNull() ?: 10)
        versionName = "1.1.0"
    }

    signingConfigs {
        create("zlink") {
            storeFile = file(keystorePath)
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        release {
            // R8: shrink, optimise and obfuscate; drop unused resources. Not debuggable.
            isMinifyEnabled = true
            isShrinkResources = true
            isDebuggable = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("zlink")
        }
        debug {
            // unchanged for sideload testing: no R8, debuggable, same key as the phone
            isDebuggable = true
            signingConfig = signingConfigs.getByName("zlink")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    // JVM unit tests (wrist kinematics, waveforms, gate/solo rules, bridge contract): pure Kotlin, no device
    testOptions { unitTests.isReturnDefaultValues = true }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.wear.compose:compose-material:1.4.0")
    implementation("androidx.wear.compose:compose-foundation:1.4.0")
    implementation("androidx.wear.compose:compose-navigation:1.4.0")
    implementation("androidx.wear:wear:1.3.0") // AmbientLifecycleObserver
    implementation("androidx.wear:wear-ongoing:1.0.0") // Ongoing Activity: keeps the drive the current app (not the watch face)
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7") // lifecycleScope in MainActivity
    implementation("androidx.health:health-services-client:1.1.0-alpha05")
    implementation("com.google.guava:guava:33.3.1-android") // ListenableFuture used by Health Services
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("com.google.android.gms:play-services-wearable:19.0.0")
    implementation("androidx.fragment:fragment-ktx:1.8.5") // play-services pulls an old Fragment; registerForActivityResult needs 1.3+
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303") // real org.json in JVM tests (android.jar only has stubs): profile + vectors parsing
}
