package com.school.sms.feature.diary

import org.junit.Assert.assertEquals
import org.junit.Test

class DiaryModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("feature:diary", DiaryModule.NAME)
    }
}
