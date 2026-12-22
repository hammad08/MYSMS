package com.school.sms.feature.auth

import org.junit.Assert.assertEquals
import org.junit.Test

class AuthModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("feature:auth", AuthModule.NAME)
    }
}
