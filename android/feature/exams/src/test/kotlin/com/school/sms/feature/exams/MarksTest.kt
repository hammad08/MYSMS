package com.school.sms.feature.exams

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.MarkAutosave
import com.school.sms.core.network.api.MarkEntryView
import com.school.sms.core.network.api.MarksSaveResult
import com.school.sms.core.network.api.MarksSaveResultRejected
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.api.MarksSheetStudent
import com.school.sms.core.network.api.MarksSheetSubject
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionsApi
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** Four children; the first already has 40. */
@OptIn(ExperimentalCoroutinesApi::class)
class MarksTest {
    private val names = listOf("Ali", "Sana", "Omar", "Hira")
    private val entries = mutableMapOf("e0" to MarkEntryView("e0", "m", "40.00", false, "Nadia", "2026-12-20T08:00:00Z"))
    private var max: String? = "50.00"
    private var locked = false
    private var online = true
    private val sent = mutableListOf<MarkAutosave>()
    private var answer: (MarkAutosave) -> MarksSaveResult = { MarksSaveResult(1, emptyList(), 0) }

    private val exams = mockk<ExamsApi> {
        coEvery { getMarks("5a", 1) } answers {
            if (!online) throw IOException()
            MarksSheet("5a", 1, locked, names.mapIndexed { i, n -> MarksSheetStudent("e$i", "s$i", n, i + 1) }, listOf(MarksSheetSubject("m", "Maths", max)), entries.values.toList(), 0, 40)
        }
        coEvery { autosaveMark(any()) } coAnswers {
            delay(100)
            if (!online) throw IOException()
            firstArg<MarkAutosave>().also { sent += it }.let(answer)
        }
    }
    private val sections = mockk<SectionsApi> { coEvery { getSection("5a") } returns Section("5a", "5", "Class 5", "A", 4) }

    private fun marks(test: suspend TestScope.(MarksViewModel) -> Unit) = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            val model = MarksViewModel(exams, sections, SavedStateHandle(mapOf("sectionId" to "5a", "term" to "1", "classSubjectId" to "m")))
            model.refresh()
            advanceUntilIdle()
            test(model)
            advanceUntilIdle()
        } finally {
            Dispatchers.resetMain()
        }
    }
    private fun MarksViewModel.type(text: String) = text.forEach { if (it == '.') point() else digit(it.digitToInt()) }
    private val MarksViewModel.now get() = state.value
    private fun arrived() = sent.map { it.propertyEntry() }
    private fun MarkAutosave.propertyEntry() = entry.let { Triple(it.enrollmentId, it.obtained, it.isAbsent) }

    @Test fun `starts at the first child without a mark, and a full mark goes on by itself`() = marks { m ->
        assertEquals(1, m.now.current)
        assertEquals("50", m.now.max)
        m.type("42") // 420 would be too much
        assertEquals(2, m.now.current)
        m.type("5")
        assertEquals(2, m.now.current) // could still become 50
        m.next()
        m.absent()
        assertNull(m.now.current)
        advanceUntilIdle()
        assertEquals(listOf(Triple("e1", "42", false), Triple("e2", "5", false), Triple("e3", "0", true)), arrived())
        assertEquals(4, m.now.done)
        assertFalse(m.now.saving)
    }

    @Test fun `half marks go to the mark that was just typed`() = marks { m ->
        m.type("42.5")
        assertEquals(1, m.now.current)
        assertEquals("42.5", m.now.typed)
        m.next()
        advanceUntilIdle()
        assertEquals("42.5", m.now.lines!![1].mark!!.value)
        assertEquals("42.5", sent.last().entry.obtained)
    }

    @Test fun `not more than the maximum`() = marks { m ->
        m.type("5")
        m.type("1")
        assertEquals("5", m.now.typed)
        assertEquals(Note(R.string.marks_most, "50"), m.now.note)
        m.type("0")
        assertEquals("50", m.now.lines!![1].mark!!.value)
    }

    @Test fun `an old mark is replaced digit by digit, or emptied`() = marks { m ->
        m.select(0)
        assertNull(m.now.typed)
        m.type("3")
        assertEquals("3", m.now.typed)
        m.delete()
        m.next()
        advanceUntilIdle()
        assertEquals(listOf(Triple("e0", null, false)), arrived())
        assertEquals("2026-12-20T08:00:00Z", sent.single().clientUpdatedAt)
        assertEquals(0, m.now.done)
    }

    @Test fun `without internet nothing more is taken and nothing is lost`() = marks { m ->
        online = false
        m.type("42")
        advanceUntilIdle()
        assertTrue(m.now.cutOff)
        assertEquals(listOf("Sana"), m.now.waiting.map { it.name })
        m.retry()
        advanceUntilIdle()
        assertTrue(m.now.cutOff)
        assertFalse(m.now.trying)
        online = true
        m.retry()
        advanceUntilIdle()
        assertFalse(m.now.cutOff)
        assertEquals(emptyList<MarkLine>(), m.now.waiting)
        assertEquals(listOf(Triple("e1", "42", false)), arrived())
    }

    @Test fun `somebody else was quicker`() = marks { m ->
        answer = { MarksSaveResult(0, listOf(MarksSaveResultRejected(it.entry.enrollmentId, "m", "stale", "")), 0) }
        entries["e1"] = MarkEntryView("e1", "m", "35.00", false, "Nadia", "2026-12-23T08:00:00Z")
        m.type("42")
        advanceUntilIdle()
        assertEquals("1970-01-01T00:00:00Z", sent.single().clientUpdatedAt)
        assertEquals("35", m.now.lines!![1].mark!!.value)
        assertEquals(Note(R.string.marks_stale, "Sana"), m.now.refused)
        assertEquals(2, m.now.current) // the person's own place
    }

    @Test fun `leaving waits until the last mark has arrived`() = marks { m ->
        m.type("5")
        var left = false
        m.leave { left = true }
        assertFalse(left)
        advanceUntilIdle()
        assertTrue(left)
        assertEquals(listOf(Triple("e1", "5", false)), arrived())
    }

    @Test fun `leaving without internet stays`() = marks { m ->
        online = false
        m.type("5")
        var left = false
        m.leave { left = true }
        advanceUntilIdle()
        assertFalse(left)
        assertTrue(m.now.cutOff)
        m.leave { left = true } // the screen has asked
        assertTrue(left)
    }

    @Test fun `locked marks can only be read`() {
        locked = true
        marks { m ->
            assertNull(m.now.current)
            m.select(1)
            m.type("4")
            assertNull(m.now.current)
        }
    }

    @Test fun `nothing can be entered before the maximum is set`() {
        max = null
        marks { m ->
            assertFalse(m.now.open)
            assertNull(m.now.current)
        }
    }
}
