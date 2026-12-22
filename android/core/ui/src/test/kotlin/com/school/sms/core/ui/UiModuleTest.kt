package com.school.sms.core.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class UiModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("core:ui", UiModule.NAME)
    }
}
