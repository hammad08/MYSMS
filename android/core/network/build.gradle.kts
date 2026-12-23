plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.hilt)
    alias(libs.plugins.ksp)
}

/** The server the app talks to. Debug builds default to the demo server on this computer, seen from the emulator. */
val schoolApiUrl: String? = providers.gradleProperty("schoolApiUrl").orNull
val buildsRelease = gradle.startParameter.taskNames.any { it.contains("release", ignoreCase = true) || it.substringAfterLast(':') in setOf("assemble", "build", "bundle") }
if (buildsRelease) require(schoolApiUrl?.startsWith("https://") == true) { "A release build needs -PschoolApiUrl=https://.../api/v1/" }

android {
    namespace = "com.school.sms.core.network"

    compileSdk = 36
    defaultConfig {
        minSdk = 26
        buildConfigField("String", "API_URL", "\"${schoolApiUrl ?: "http://10.0.2.2:3000/api/v1/"}\"")
    }
    buildFeatures {
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    api(libs.retrofit)
    api(libs.okhttp)
    implementation(libs.retrofit.kotlinx.serialization)
    api(libs.kotlinx.serialization.json)
    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    implementation(project(":core:common"))
    testImplementation(libs.junit)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.kotlinx.coroutines.test)
}
