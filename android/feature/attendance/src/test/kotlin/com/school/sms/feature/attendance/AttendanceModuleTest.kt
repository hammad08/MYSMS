package com.school.sms.feature.attendance

import org.junit.Assert.assertEquals
import org.junit.Test

class AttendanceModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("feature:attendance", AttendanceModule.NAME)
    }
}
