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
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import retrofit2.HttpException
import retrofit2.Response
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

    private val refusedAsLocked = HttpException(Response.error<Any>(409, """{"error":{"code":"locked","message":"locked","details":[],"request_id":"r"}}""".toResponseBody("application/json".toMediaType())))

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

    @Test fun `more than the maximum stays in sight and is never saved`() = marks { m ->
        m.type("55")
        assertEquals("55", m.now.typed)
        assertEquals(Note(R.string.marks_most, "50"), m.now.note)
        m.next()
        m.select(3)
        m.type("5.")
        m.commit() // as when the app goes to the background
        assertEquals("55" to 1, m.now.typed to m.now.current)
        assertEquals(listOf("55"), m.now.unsaved.map { it.mark!!.value })
        advanceUntilIdle()
        assertEquals(0, sent.size)
        m.delete()
        assertNull(m.now.note)
        m.type("0")
        advanceUntilIdle()
        assertEquals("50", m.now.lines!![1].mark!!.value)
        assertEquals(listOf(Triple("e1", "50", false)), arrived())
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
        entries["e1"] = MarkEntryView("e1", "m", "42.00", false, "me", "2026-12-23T08:00:00Z")
        entries["e3"] = MarkEntryView("e3", "m", "20.00", false, "Nadia", "2026-12-23T08:00:00Z")
        m.retry()
        advanceUntilIdle()
        assertFalse(m.now.cutOff)
        assertEquals(emptyList<MarkLine>(), m.now.waiting)
        assertEquals("20", m.now.lines!![3].mark!!.value) // what others entered meanwhile shows too
        assertEquals(listOf(Triple("e1", "42", false)), arrived())
    }

    @Test fun `somebody else was quicker`() = marks { m ->
        answer = { MarksSaveResult(0, listOf(MarksSaveResultRejected(it.entry.enrollmentId, "m", "stale", "")), 0) }
        entries["e1"] = MarkEntryView("e1", "m", "35.00", false, "Nadia", "2026-12-23T08:00:00Z")
        m.type("42")
        advanceUntilIdle()
        assertEquals("1970-01-01T00:00:00Z", sent.single().clientUpdatedAt)
        assertEquals("35", m.now.lines!![1].mark!!.value)
        assertEquals(R.string.marks_stale to listOf("Sana"), m.now.refused!!.let { it.text to it.lines.map(MarkLine::name) })
        assertEquals(2, m.now.current) // the person's own place
    }

    /** Refuses as the server does: somebody else changed the mark after the time that is sent along. */
    private fun likeTheServer() {
        answer = { a ->
            val stale = entries[a.entry.enrollmentId]?.let { it.updatedByName != "me" && it.updatedAt > a.clientUpdatedAt!! } == true
            if (stale) MarksSaveResult(0, listOf(MarksSaveResultRejected(a.entry.enrollmentId, "m", "stale", "")), 0)
            else MarksSaveResult(1, emptyList(), 0).also { entries[a.entry.enrollmentId] = MarkEntryView(a.entry.enrollmentId, "m", a.entry.obtained, false, "me", "2026-12-23T10:00:00Z") }
        }
    }
    private fun nadia(child: String, mark: String) { entries[child] = MarkEntryView(child, "m", mark, false, "Nadia", "2026-12-23T08:00:00Z") }

    @Test fun `of several waiting marks none replaces what somebody else entered meanwhile`() = marks { m ->
        likeTheServer()
        online = false
        m.type("42")
        m.type("43")
        m.type("44")
        advanceUntilIdle()
        assertEquals(3, m.now.waiting.size)
        nadia("e1", "35.00")
        nadia("e2", "36.00")
        online = true
        m.retry()
        advanceUntilIdle()
        assertEquals(listOf("40", "35", "36", "44"), m.now.lines!!.map { it.mark!!.value })
        assertEquals("36.00", entries["e2"]!!.obtained)
        assertEquals(listOf("Sana", "Omar"), m.now.refused!!.lines.map { it.name })
        assertFalse(m.now.cutOff)
    }

    @Test fun `coming back to the screen while a mark is typed does not hide that somebody else entered one`() = marks { m ->
        likeTheServer()
        m.type("5")
        nadia("e1", "35.00")
        m.refresh()
        advanceUntilIdle()
        m.next()
        advanceUntilIdle()
        assertEquals("35", m.now.lines!![1].mark!!.value)
        assertEquals(listOf("Sana"), m.now.refused!!.lines.map { it.name })
        // Now that the person has seen it, they may correct it.
        m.select(1)
        m.type("5")
        m.next()
        advanceUntilIdle()
        assertEquals("5", entries["e1"]!!.obtained)
    }

    @Test fun `a lock names every mark that did not arrive`() = marks { m ->
        online = false
        m.type("42")
        m.type("43")
        m.type("4")
        advanceUntilIdle()
        assertTrue(m.now.cutOff)
        assertEquals(listOf("42", "43", "4"), m.now.unsaved.map { it.mark!!.value })
        locked = true
        answer = { throw refusedAsLocked }
        online = true
        entries["e2"] = MarkEntryView("e2", "m", "43.00", false, "me", "2026-12-23T08:00:00Z") // had arrived, only its answer was lost
        m.retry()
        advanceUntilIdle()
        val note = m.now.refused!!
        assertEquals(R.string.marks_locked_meanwhile, note.text)
        assertEquals(listOf("Sana" to "42", "Hira" to "4"), note.lines.map { it.name to it.mark!!.value })
        assertTrue(m.now.locked)
        assertFalse(m.now.cutOff)
        assertFalse(m.now.saving)
        assertEquals(2, m.now.done)
    }

    @Test fun `a lock that is gone again when asked does not go round in circles`() = marks { m ->
        answer = { throw refusedAsLocked }
        m.type("42")
        advanceUntilIdle()
        assertEquals(listOf("Sana"), m.now.refused!!.lines.map { it.name })
        assertEquals(1, sent.size)
    }

    @Test fun `a refused mark is not shown as saved when the school's own cannot be loaded`() = marks { m ->
        nadia("e1", "35.00")
        answer = { online = false; MarksSaveResult(0, listOf(MarksSaveResultRejected(it.entry.enrollmentId, "m", "stale", "")), 0) }
        m.type("42")
        advanceUntilIdle()
        assertTrue(m.now.cutOff)
        assertFalse(m.now.saving)
        m.retry()
        advanceUntilIdle()
        assertTrue(m.now.cutOff)
        assertFalse(m.now.trying)
        online = true
        m.retry()
        advanceUntilIdle()
        assertFalse(m.now.cutOff)
        assertEquals("35", m.now.lines!![1].mark!!.value)
        assertEquals(listOf("Sana"), m.now.refused!!.lines.map { it.name })
        assertEquals(1, sent.size)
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
