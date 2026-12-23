package com.school.sms.feature.exams

import com.school.sms.core.network.api.ClassSubject
import com.school.sms.core.network.api.GradeBand
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ExamsTest {
    private fun d(n: String) = n.toBigDecimal()

    @Test fun `numbers the way people write them`() {
        assertEquals(listOf("50", "42.5", "0", "0.25", "100"), listOf("50.00", "42.50", "0.00", "0.25", "100").map(::plain))
        assertEquals("4.", typedNumber("4,", 4))
        for (wrong in listOf("12345", "1.234", "-1", "a", "1.2.3")) assertNull(wrong, typedNumber(wrong, 4))
    }

    @Test fun `a percentage never looks better than it is`() {
        assertEquals(79, percent(d("39.9"), d("50")))
        assertEquals(39, percent(d("39.99"), d("100")))
        assertFalse(passes(d("39.99"), d("100"), 40))
        assertTrue(passes(d("40"), d("100"), 40))
        assertTrue(passes(d("13.2"), d("33"), 40))
    }

    private val grades = listOf("A", "B", "F").map { GradeBand(it, "0", "0", false) }

    @Test fun `grade limits leave no gap`() {
        assertEquals(
            listOf(GradeBand("A", "80.00", "100.00", false), GradeBand("B", "40.00", "79.99", false), GradeBand("F", "0.00", "39.99", true)),
            bandsFrom(grades, listOf("80", "40", "0"), 40),
        )
        for (wrong in listOf(listOf("40", "40", "0"), listOf("101", "40", "0"), listOf("80", "", "0"), listOf("80", "40", "1"))) assertNull("$wrong", bandsFrom(grades, wrong, 40))
    }

    @Test fun `only changed maximum marks are sent`() {
        val english = Cell("e", 1)
        val maths = Cell("m", 1)
        val saved = MaxMarks("Class 5", listOf(ClassSubject("e", "5", "s", "English", 1)), mapOf(english to "50"))
        assertEquals(listOf(maths to "40"), saved.changes(mapOf(english to "50", maths to "40")))
        assertEquals(setOf(english, maths), saved.wrong(mapOf(english to "", maths to "0")))
        assertEquals(emptySet<Cell>(), saved.wrong(mapOf(maths to ""))) // was empty before
    }
}
