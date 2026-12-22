package com.school.sms.feature.home

import org.junit.Assert.assertEquals
import org.junit.Test

class HomeModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("feature:home", HomeModule.NAME)
    }
}
