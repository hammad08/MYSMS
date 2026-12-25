package com.school.sms.feature.students

import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Test

class ImportOnAndroidTest {
    private val cases = ImportCases(InstrumentationRegistry.getInstrumentation().context.assets.open("import-cases.json").reader().use { it.readText() })

    @Test fun templates() = cases.templates()
    @Test fun files() = cases.files()
    @Test fun rows() = cases.rows()
}
