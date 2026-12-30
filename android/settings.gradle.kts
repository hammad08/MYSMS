pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "school-management"

include(":app")
include(":core:ui")
include(":core:network")
include(":core:database")
include(":core:common")
include(":feature:auth")
include(":feature:home")
include(":feature:students")
include(":feature:attendance")
include(":feature:scanner")
include(":feature:exams")
include(":feature:diary")
include(":feature:whatsapp")
include(":feature:settings")
include(":feature:schools")
