package com.school.sms.core.network

import org.junit.Assert.assertEquals
import org.junit.Test

class NetworkModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("core:network", NetworkModule.NAME)
    }
}
