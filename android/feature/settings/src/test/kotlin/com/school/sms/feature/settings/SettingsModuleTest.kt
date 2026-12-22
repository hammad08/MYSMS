package com.school.sms.feature.settings

import org.junit.Assert.assertEquals
import org.junit.Test

class SettingsModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("feature:settings", SettingsModule.NAME)
    }
}
