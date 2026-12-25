package com.school.sms.feature.exams

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModelStore
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.MarkBox
import com.school.sms.core.database.MarkChange
import com.school.sms.core.database.MarksStore
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.MarkEntryView
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.api.MarksSheetStudent
import com.school.sms.core.network.api.MarksSheetSubject
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionsApi
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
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
import com.school.sms.core.ui.R as UiR

/** Four children; the first already has 40. How marks get to the school is tested in core/database. */
@OptIn(ExperimentalCoroutinesApi::class)
class MarksTest {
    private val names = listOf("Ali", "Sana", "Omar", "Hira")
    private val entries = mutableMapOf("e0" to MarkEntryView("e0", "m", "40.00", false, "Nadia", "2026-12-20T08:00:00Z"))
    private var max: String? = "50.00"
    private var locked = false
    private var online = true
    private val saved = mutableListOf<Triple<String, String, String>>()
    private val rows = MutableStateFlow(emptyList<MarkChange>())

    private val exams = mockk<ExamsApi> {
        coEvery { getMarks("5a", 1) } answers {
            if (!online) throw IOException()
            MarksSheet("5a", 1, locked, names.mapIndexed { i, n -> MarksSheetStudent("e$i", "s$i", n, i + 1) }, listOf(MarksSheetSubject("m", "Maths", max)), entries.values.toList(), 0, 40)
        }
    }
    private fun row(child: String, value: String, state: String = ChangeState.WAITING, theirs: String? = null) =
        MarkChange("me", child, "m", 1, "5a", "s", names[child.drop(1).toInt()], 1, "Maths", "5-A", value, "", "id-$child", "2026-12-23T08:00:00Z", state, theirs = theirs)
    private val store = mockk<MarksStore> {
        every { changes } returns rows
        coEvery { seen(any()) } returns Unit
        coEvery { save(any(), any(), any(), any()) } coAnswers {
            delay(100)
            val box = firstArg<MarkBox>()
            saved += Triple(box.enrollment, secondArg(), thirdArg())
            rows.update { list -> list.filter { it.enrollmentId != box.enrollment } + row(box.enrollment, secondArg()) }
        }
    }
    private val sections = mockk<SectionsApi> { coEvery { getSection("5a") } returns Section("5a", "5", "Class 5", "A", 4) }

    private fun marks(test: suspend TestScope.(MarksViewModel) -> Unit) = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val owner = ViewModelStore()
        try {
            val model = MarksViewModel(exams, sections, store, { emptyList() }, SavedStateHandle(mapOf("sectionId" to "5a", "term" to "1", "classSubjectId" to "m")))
            owner.put("m", model)
            model.refresh()
            advanceUntilIdle()
            test(model)
            advanceUntilIdle()
        } finally {
            owner.clear() // or it would watch the marks for ever
            Dispatchers.resetMain()
        }
    }
    private fun MarksViewModel.type(text: String) = text.forEach { if (it == '.') point() else digit(it.digitToInt()) }
    private val MarksViewModel.now get() = state.value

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
        assertEquals(listOf(Triple("e1", "42", ""), Triple("e2", "5", ""), Triple("e3", "a", "")), saved)
        assertEquals(4, m.now.done)
        assertEquals(3, m.now.waiting)
    }

    @Test fun `half marks go to the mark that was just typed`() = marks { m ->
        m.type("42.5")
        assertEquals(1, m.now.current)
        assertEquals("42.5", m.now.typed)
        m.next()
        advanceUntilIdle()
        assertEquals("42.5", m.now.lines!![1].mark!!.value)
        assertEquals("42.5", saved.last().second)
    }

    @Test fun `more than the maximum stays in sight and is never saved`() = marks { m ->
        m.type("55")
        assertEquals("55", m.now.typed)
        assertEquals(Note(R.string.marks_most, "50"), m.now.note)
        m.next()
        m.select(3)
        m.type("5.")
        m.commit() // as when the app goes to the background
        assertEquals("55" to 1, m.now.typed to m.now.current)
        advanceUntilIdle()
        assertEquals(0, saved.size)
        m.delete()
        assertNull(m.now.note)
        m.type("0")
        advanceUntilIdle()
        assertEquals("50", m.now.lines!![1].mark!!.value)
        assertEquals(listOf(Triple("e1", "50", "")), saved)
    }

    @Test fun `an emptied box does not count as done`() = marks { m ->
        assertEquals(1, m.now.done)
        m.select(0)
        m.delete()
        assertEquals(1, m.now.done) // 4 is left
        m.delete()
        assertEquals(0, m.now.done)
    }

    @Test fun `an old mark is replaced digit by digit, or emptied`() = marks { m ->
        m.select(0)
        assertNull(m.now.typed)
        m.type("3")
        assertEquals("3", m.now.typed)
        m.delete()
        m.next()
        advanceUntilIdle()
        assertEquals(listOf(Triple("e0", "", "40")), saved) // with what the box held before
        assertEquals(0, m.now.done)
    }

    @Test fun `marks can be entered without internet, and stay when the screen is closed at once`() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val owner = ViewModelStore()
        val m = MarksViewModel(exams, sections, store, { emptyList() }, SavedStateHandle(mapOf("sectionId" to "5a", "term" to "1", "classSubjectId" to "m")))
        owner.put("m", m)
        m.refresh()
        advanceUntilIdle()
        online = false
        m.type("4")
        m.commit()
        assertEquals("4" to true, m.now.lines!![1].let { it.mark!!.value to it.waiting })
        testScheduler.runCurrent()
        owner.clear()
        advanceUntilIdle()
        assertEquals(listOf(Triple("e1", "4", "")), saved)
        Dispatchers.resetMain()
    }

    @Test fun `marks from before are there again, and those that arrived no longer count as waiting`() {
        rows.value = listOf(row("e1", "35"), row("e2", "a", ChangeState.SENT))
        marks { m ->
            assertEquals(listOf("40", "35", "0", null), m.now.lines!!.map { it.mark?.value })
            assertEquals(1, m.now.waiting)
            assertEquals(3, m.now.current)
            // The school's list has it now, so it leaves this phone's list. The mark must not disappear for a moment.
            entries["e1"] = MarkEntryView("e1", "m", "35.00", false, "me", "2026-12-23T08:00:00Z")
            rows.value = listOf(row("e2", "a", ChangeState.SENT))
            advanceUntilIdle()
            assertEquals("35", m.now.lines!![1].mark!!.value)
            assertEquals(0, m.now.waiting)
        }
    }

    @Test fun `somebody else was quicker - the school's mark is shown and both are offered`() = marks { m ->
        m.type("42")
        advanceUntilIdle()
        rows.value = listOf(row("e1", "42", ChangeState.DIFFERS, theirs = "35"))
        advanceUntilIdle()
        assertEquals("35", m.now.lines!![1].mark!!.value)
        assertEquals(listOf("42" to "35"), m.now.problems.map { it.value to it.theirs })
        assertEquals(2, m.now.current) // the person's own place
        // Typing a mark again is a choice too, made with the school's mark in sight.
        m.select(1)
        m.type("5")
        m.next()
        advanceUntilIdle()
        assertEquals(Triple("e1", "5", "35"), saved.last())
    }

    @Test fun `coming back keeps what is being typed`() = marks { m ->
        m.type("5")
        entries["e2"] = MarkEntryView("e2", "m", "20.00", false, "Nadia", "2026-12-23T08:00:00Z")
        m.refresh()
        advanceUntilIdle()
        assertEquals("5" to 1, m.now.typed to m.now.current)
        assertEquals("20", m.now.lines!![2].mark!!.value)
    }

    @Test fun `a class that this phone never saw needs internet once`() {
        online = false
        marks { m ->
            assertEquals(UiR.string.ui_offline, m.now.failure)
            assertNull(m.now.lines)
            online = true
            m.refresh()
            advanceUntilIdle()
            assertNull(m.now.failure)
            assertTrue(m.now.open)
        }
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
