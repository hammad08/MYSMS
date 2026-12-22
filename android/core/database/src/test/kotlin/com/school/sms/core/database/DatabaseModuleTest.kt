package com.school.sms.core.database

import org.junit.Assert.assertEquals
import org.junit.Test

class DatabaseModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("core:database", DatabaseModule.NAME)
    }
}
