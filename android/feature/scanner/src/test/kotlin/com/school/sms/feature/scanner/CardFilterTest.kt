package com.school.sms.feature.scanner

import org.junit.Assert.assertEquals
import org.junit.Test

class CardFilterTest {
    @Test
    fun `a card held to the camera counts once, and again only after it was away`() {
        val f = CardFilter(awayMs = 2_000)
        val seen = listOf("a" to 0L, "a" to 1_500L, "a" to 3_000L, "b" to 3_100L, "a" to 3_200L, "a" to 5_300L)
        assertEquals(listOf(true, false, false, true, true, true), seen.map { (text, at) -> f.isNew(text, at) })
    }
}
