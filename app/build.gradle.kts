plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Numéro de version : numéro de compilation GitHub Actions, ou 1 en local.
val buildNumber = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

// Clé de signature personnelle, fournie par les secrets du dépôt GitHub.
val keystorePath: String? = System.getenv("OMNIDOC_KEYSTORE")

android {
    namespace = "io.github.jpnlnx.omnidoc"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.github.jpnlnx.omnidoc"
        minSdk = 31
        targetSdk = 35
        versionCode = buildNumber
        versionName = "0.1.$buildNumber"
    }

    signingConfigs {
        if (keystorePath != null) {
            create("personal") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("OMNIDOC_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("OMNIDOC_KEY_ALIAS")
                keyPassword = System.getenv("OMNIDOC_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (keystorePath != null) {
                signingConfigs.getByName("personal")
            } else {
                signingConfigs.getByName("debug")
            }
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

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
}
