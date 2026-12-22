package com.school.sms.feature.exams

import org.junit.Assert.assertEquals
import org.junit.Test

class ExamsModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("feature:exams", ExamsModule.NAME)
    }
}
