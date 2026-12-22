package com.school.sms.feature.students

import org.junit.Assert.assertEquals
import org.junit.Test

class StudentsModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("feature:students", StudentsModule.NAME)
    }
}
