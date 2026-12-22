package com.school.sms.feature.scanner

import org.junit.Assert.assertEquals
import org.junit.Test

class ScannerModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("feature:scanner", ScannerModule.NAME)
    }
}
