package com.school.sms.core.common

import org.junit.Assert.assertEquals
import org.junit.Test

class CommonModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("core:common", CommonModule.NAME)
    }
}
