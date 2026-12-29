package com.school.sms.feature.diary

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModelStore
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.DiaryChange
import com.school.sms.core.database.DiaryStore
import com.school.sms.core.database.SendStep
import com.school.sms.core.database.SendsStore
import com.school.sms.core.database.Homework
import com.school.sms.core.database.UploadOutcome
import com.school.sms.core.database.mine
import com.school.sms.core.database.subjectsIn
import com.school.sms.core.database.with
import com.school.sms.core.network.ApiJson
import com.school.sms.core.network.SecretStore
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.AttendanceSettings
import com.school.sms.core.network.api.AuthApi
import com.school.sms.core.network.api.ClassSubject
import com.school.sms.core.network.api.ClassSubjectPage
import com.school.sms.core.network.api.ClassSubjectsApi
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.DiaryApi
import com.school.sms.core.network.api.DiaryEntry
import com.school.sms.core.network.api.DiaryEntryPage
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.DiarySendRequest
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.SchoolClassPage
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionPage
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.SendAccepted
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionPage
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.network.api.StudentSummaryPage
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.api.TeacherAssignment
import com.school.sms.core.network.api.TokenPair
import com.school.sms.core.network.api.TokenPairTokenType
import com.school.sms.core.ui.SchoolTime
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException
import java.time.DayOfWeek.FRIDAY
import java.time.DayOfWeek.SUNDAY
import java.time.LocalDate

@OptIn(ExperimentalCoroutinesApi::class)
class DiaryTest {
    // The rules

    private fun december(day: Int) = LocalDate.of(2026, 12, day)
    private val session = LocalDate.of(2026, 4, 1)..LocalDate.of(2027, 3, 31)
    private fun shown(chosen: Int, today: Int = 21) = strip(december(chosen), december(today), setOf(SUNDAY), session).map { it.dayOfMonth }

    @Test fun `the strip has the school days around today`() {
        assertEquals(listOf(16, 17, 18, 19, 21, 22), shown(21))
        assertEquals(listOf(16, 17, 18, 19, 21, 22), shown(16))
        assertEquals(listOf(4, 5, 7, 8, 9, 10), shown(9)) // an older day is shown with those before it
        assertEquals(listOf(17, 18, 19, 20, 21), shown(20, today = 20).dropWhile { it < 17 }) // a holiday that was chosen is there too
        assertEquals(listOf(LocalDate.of(2027, 3, 31)), strip(LocalDate.of(2027, 3, 31), december(21), setOf(SUNDAY), session).takeLast(1))
    }

    @Test fun `days off come from the school, counted from Sunday`() {
        assertEquals(setOf(SUNDAY, FRIDAY), daysOff(listOf(0, 5)))
        assertEquals(emptySet<Any>(), daysOff((0..6).toList())) // or there would be no day to show
        assertEquals(listOf(21, 22, 23), nextSchoolDays(december(19), setOf(SUNDAY), 3).map { it.dayOfMonth })
    }

    @Test fun `who may write and send what`() {
        assertNull(admin.subjectsIn("5a"))
        assertNull(teacher("5a" to null, "5a" to "ma").subjectsIn("5a"))
        assertEquals(setOf("ma"), teacher("5a" to "ma", "4a" to null).subjectsIn("5a"))
        assertEquals(emptySet<String>(), teacher("4a" to null).subjectsIn("5a"))
        assertTrue(admin.maySendDiary)
        assertFalse(teacher("5a" to null).maySendDiary)
        assertTrue(teacher("5a" to null, send = true).maySendDiary)
    }

    // The screen's model, against a server that keeps one diary

    private val today = SchoolTime.today()
    private val admin = Me("u", "Admin", null, Role.ADMIN, "s", "School", Language.EN, emptyList(), emptyList())
    private fun teacher(vararg own: Pair<String, String?>, send: Boolean = false) =
        Me("t", "Teacher", null, Role.TEACHER, "s", "School", Language.EN, if (send) listOf("diary.send_scoped") else emptyList(), own.map { (s, m) -> TeacherAssignment("a", "t", null, s, s, m, m) })

    private fun line(subject: String, homework: String, notes: String? = null) = DiaryLine(subject, subject, homework, notes, null)
    private fun entry(version: Int, sent: Int?, vararg lines: DiaryLine) = DiaryEntry("d", "5a", "Class 5-A", "$today", lines.toList(), version, sent, "t", "2026-12-21T05:00:00Z")
    private fun refusal(status: Int, code: String, field: String = "") =
        HttpException(Response.error<Any>(status, """{"error":{"code":"$code","message":"No","details":[{"field":"$field","code":"$field","message":"No"}],"request_id":"r"}}""".toResponseBody("application/json".toMediaType())))

    private var stored: DiaryEntry? = null
    private val diary = mockk<DiaryApi>()
    private val auth = mockk<AuthApi>()
    private val sections = mockk<SectionsApi>()

    /** The diary's part of this phone. How it gets to the school is tested in core/database. */
    private val rows = MutableStateFlow(emptyList<DiaryChange>())
    private val kept = mutableListOf<Triple<String, Homework?, Homework?>>()
    private var online = true
    private val store = mockk<DiaryStore>()
    private val steps = MutableStateFlow(emptyList<SendStep>())
    private val sends = mockk<SendsStore> {
        every { steps } returns this@DiaryTest.steps
        coEvery { diary(any(), any(), any(), any()) } answers { this@DiaryTest.steps.value = listOf(SendStep("u", "c", SendStep.DIARY, "${firstArg<String>()}:${secondArg<String>()}", thirdArg(), "", "2026-12-21T05:00:00Z")) }
    }
    private val signedIn = SessionStore(object : SecretStore {
        override fun read(): String? = null
        override fun write(value: String?) = Unit
    })
    private fun signIn(me: Me) = signedIn.signIn(TokenPair("a", "r", TokenPairTokenType.BEARER, 1, me))
    private val models = ViewModelStore()

    private fun <T> page(list: List<T>) = list to Pagination(1, 200, list.size, 1)
    private fun child(n: Int, agreed: Boolean = true) = StudentSummary("$n", "$n", "Child $n", null, "Class 5", "A", "5a", n, agreed, "+92 *** ***$n")

    @Before fun server() {
        Dispatchers.setMain(StandardTestDispatcher())
        signIn(admin)
        coEvery { auth.getMe() } throws IOException()
        coEvery { sections.listSections(any(), any(), any()) } returns page(listOf(Section("5a", "5", "Class 5", "A", 3))).let { (d, p) -> SectionPage(d, p) }
        coEvery { diary.listDiary(any(), any(), any(), any(), any(), any()) } answers { listOfNotNull(stored).let { DiaryEntryPage(it, Pagination(1, 20, it.size, 1)) } }
        every { store.changes } returns rows
        coEvery { store.save(any(), any(), any(), any(), any(), any(), any(), any()) } coAnswers {
            val text = { h: Homework? -> h?.let { ApiJson.encodeToString(Homework.serializer(), it) } }
            kept += Triple(arg<String>(3), arg<Homework?>(5), arg<Homework?>(6))
            rows.update { list -> list.filter { it.subjectId != arg<String>(3) } + DiaryChange("u", arg(0), arg(2), arg(3), arg(4), arg(1), text(arg(5)), text(arg(6)), "id", "2026-12-21T05:00:00Z") }
        }
        coEvery { store.upload() } coAnswers { if (online) arrive(); if (online) UploadOutcome.DONE else UploadOutcome.OFFLINE }
    }

    /** As when the upload is done and the school's diary has been read again. */
    private fun arrive() {
        val before = stored
        stored = before.with(rows.value, "5a", "$today")?.copy(id = "d", version = (before?.version ?: 0) + 1)
        rows.value = emptyList()
    }

    @After fun reset() = Dispatchers.resetMain()

    private fun TestScope.opened(): DiaryViewModel {
        val sessions = mockk<SessionsApi>()
        val classes = mockk<ClassesApi>()
        val settings = mockk<SettingsApi>()
        val subjects = mockk<ClassSubjectsApi>()
        val students = mockk<StudentsApi>()
        coEvery { sessions.listSessions(any(), any()) } returns page(listOf(Session("y", "now", "${today.minusMonths(6)}", "${today.plusMonths(6)}", true))).let { (d, p) -> SessionPage(d, p) }
        coEvery { classes.listSchoolClasses(any(), any(), any()) } returns page(listOf(SchoolClass("5", "y", "Class 5", 1))).let { (d, p) -> SchoolClassPage(d, p) }
        coEvery { settings.getAttendanceSettings() } returns AttendanceSettings("08:30", listOf(0))
        coEvery { subjects.listClassSubjects(any(), any(), "5") } returns page(listOf("en", "ma", "ur").mapIndexed { i, s -> ClassSubject(s, "5", s, s, i) }).let { (d, p) -> ClassSubjectPage(d, p) }
        coEvery { students.listStudents(any(), any(), any(), any(), "5a", any(), any()) } returns page(listOf(child(1), child(2), child(3, agreed = false))).let { (d, p) -> StudentSummaryPage(d, p) }
        return DiaryViewModel(SavedStateHandle(), diary, auth, settings, sessions, classes, sections, subjects, students, store, sends, signedIn).also { models.put("m", it);  it.refresh(); advanceUntilIdle() }
    }

    private fun test(work: suspend TestScope.() -> Unit) = runTest { try { work() } finally { models.clear() } }

    private fun TestScope.write(model: DiaryViewModel, draft: Draft) { model.write(draft); model.save(); advanceUntilIdle() }

    @Test fun `homework is in the diary at once, also without internet`() = test {
        val model = opened()
        online = false
        assertEquals(listOf("en", "ma", "ur"), model.state.value.unwritten.map { it.subjectId })
        assertEquals(2, model.state.value.parents)
        write(model, Draft("ma", "ma", " Exercise 4.2 ", deadline = today.plusDays(1)))
        assertEquals(Triple("ma", Homework("Exercise 4.2", null, "${today.plusDays(1)}"), null), kept.single())
        write(model, Draft("ur", "ur", "Lesson 7", "Bring the book"))
        assertEquals(listOf("ma", "ur"), model.state.value.entry!!.lines.map { it.subjectId })
        assertEquals("Bring the book", model.state.value.entry!!.lines[1].notes)
        assertEquals(2, model.state.value.waiting)
        assertNull(model.state.value.draft)
        assertEquals(listOf("en"), model.state.value.unwritten.map { it.subjectId })
        coVerify(exactly = 0) { diary.sendDiary(any(), any()) }
        arrive()
        advanceUntilIdle()
        assertEquals(0, model.state.value.waiting)
        assertEquals(listOf("ma", "ur"), model.state.value.entry!!.lines.map { it.subjectId })
    }

    @Test fun `a subject teacher writes only their subject`() = test {
        signIn(teacher("5a" to "ma"))
        stored = entry(1, null, line("en", "Write"), line("ma", "Old"))
        val model = opened()
        assertFalse(model.state.value.mayWrite("en"))
        assertEquals(emptyList<Any>(), model.state.value.unwritten)
        write(model, line("ma", "Old").draft().copy(homework = "New"))
        assertEquals(Triple("ma", Homework("New"), Homework("Old")), kept.single())
        assertEquals(listOf("Write", "New"), model.state.value.entry!!.lines.map { it.homework })
    }

    @Test fun `the same homework changed by someone else is shown while it is being written`() = test {
        stored = entry(1, null, line("ma", "Old"))
        val model = opened()
        model.write(line("ma", "Old").draft().copy(homework = "Mine"))
        stored = entry(2, null, line("ma", "Theirs"))
        model.refresh()
        advanceUntilIdle()
        assertEquals("Theirs", model.state.value.theirs!!.homework)
        assertEquals("Mine", model.state.value.draft!!.homework)
        model.save()
        advanceUntilIdle()
        assertEquals(Homework("Theirs"), kept.single().third) // seen, and replaced on purpose
        stored = null
        val again = line("ma", "Mine").draft()
        model.write(again)
        rows.value = emptyList()
        advanceUntilIdle()
        assertTrue(model.state.value.gone)
    }

    @Test fun `a difference found later shows the school's homework and offers both`() = test {
        stored = entry(1, null, line("ma", "Theirs"))
        rows.value = listOf(DiaryChange("u", "5a", "$today", "ma", "ma", "5-A", """{"homework":"Mine"}""", null, "id", "2026-12-21T05:00:00Z", ChangeState.DIFFERS, problem = "stale", theirs = """{"homework":"Theirs"}"""))
        val model = opened()
        assertEquals("Theirs", model.state.value.entry!!.lines.single().homework)
        assertEquals("Mine", model.state.value.problems.single().mine!!.homework)
        assertEquals(0, model.state.value.waiting)
    }

    @Test fun `the last homework can be removed, unless parents have the diary`() = test {
        stored = entry(3, 3, line("ma", "Old"))
        val model = opened()
        fun remove() { model.write(line("ma", "Old").draft()); model.remove(); advanceUntilIdle() }
        remove()
        assertEquals(R.string.diary_only_line_sent, model.state.value.message)
        assertEquals(0, kept.size)
        stored = entry(3, null, line("ma", "Old"))
        model.refresh()
        advanceUntilIdle()
        remove()
        assertNull(model.state.value.entry)
        assertEquals(Triple("ma", null, Homework("Old")), kept.single())
    }

    @Test fun `parents get only what the school has`() = test {
        coEvery { diary.sendDiary("d", any()) } returns SendAccepted("b", 2, 1, 0)
        val model = opened()
        online = false
        write(model, Draft("ma", "ma", "Exercise 4"))
        model.send()
        advanceUntilIdle()
        assertNull(model.state.value.message)
        assertTrue(model.state.value.queued)
        coVerify(exactly = 1) { sends.diary("5a", "$today", any(), match { it.single().homework == "Exercise 4" }) }
        coVerify(exactly = 0) { diary.sendDiary(any(), any()) }
        steps.value = emptyList()
        advanceUntilIdle()
        assertFalse(model.state.value.queued)
        online = true
        model.send()
        advanceUntilIdle()
        assertEquals(2, model.state.value.sent!!.queued)
        coVerify(exactly = 1) { diary.sendDiary("d", DiarySendRequest(version = 1)) }
    }

    @Test fun `only the diary on the screen is sent`() = test {
        stored = entry(1, null, line("ma", "Old"))
        coEvery { diary.sendDiary("d", any()) } answers { if (secondArg<DiarySendRequest>().version != stored!!.version) throw refusal(409, "conflict"); SendAccepted("b", 2, 1, 0) }
        val model = opened()
        stored = entry(2, null, line("ma", "New"))
        model.send()
        advanceUntilIdle()
        assertNull(model.state.value.sent)
        assertEquals(R.string.diary_changed_before_send, model.state.value.message)
        assertEquals("New", model.state.value.entry!!.lines.single().homework)
        model.send()
        advanceUntilIdle()
        assertEquals(2, model.state.value.entry!!.lastSentVersion)
        assertEquals(2, model.state.value.sent!!.queued)
    }

    @Test fun `a diary whose answer was lost is tried again by the phone`() = test {
        stored = entry(1, null, line("ma", "Old"))
        val model = opened()
        coEvery { diary.sendDiary(any(), any()) } throws IOException()
        model.send()
        advanceUntilIdle()
        assertTrue(model.state.value.queued)
        stored = entry(1, 1, line("ma", "Old"))
        steps.value = emptyList()
        advanceUntilIdle()
        assertEquals(1, model.state.value.entry!!.lastSentVersion)
    }

    @Test fun `why it was not sent`() = test {
        stored = entry(1, null, line("ma", "Old"))
        val model = opened()
        for ((problem, text) in listOf(refusal(403, "forbidden") to com.school.sms.core.ui.R.string.ui_not_allowed, refusal(400, "conflict") to R.string.diary_send_failed)) {
            coEvery { diary.sendDiary(any(), any()) } throws problem
            model.send()
            advanceUntilIdle()
            assertEquals(text, model.state.value.message)
            assertNull(model.state.value.entry!!.lastSentVersion)
        }
    }

    @Test fun `the permission to send is asked again when the screen comes back, and what is being written stays`() = test {
        signIn(teacher("5a" to null, send = true))
        stored = entry(1, null, line("ma", "Old"))
        val model = opened()
        assertTrue(model.state.value.maySend)
        assertFalse(model.state.value.sendingOn) // the server did not say that WhatsApp is connected
        model.write(Draft("en", "en", "Half a sen"))
        coEvery { auth.getMe() } returns teacher("5a" to null, send = true).copy(sendingOn = true)
        model.refresh()
        advanceUntilIdle()
        assertTrue(model.state.value.maySend && model.state.value.sendingOn)
        coEvery { auth.getMe() } returns teacher("5a" to null)
        model.refresh()
        advanceUntilIdle()
        assertFalse(model.state.value.maySend)
        assertEquals("Half a sen", model.state.value.draft!!.homework)
    }

    @Test fun `a class taken away from the teacher is no longer shown`() = test {
        signIn(teacher("5a" to null))
        stored = entry(1, null, line("ma", "Old"))
        val model = opened()
        assertNotNull(model.state.value.entry)
        coEvery { sections.listSections(any(), any(), any()) } returns SectionPage(emptyList(), Pagination(1, 200, 0, 1))
        model.refresh()
        advanceUntilIdle()
        assertNull(model.state.value.entry)
        assertNull(model.state.value.section)
        assertFalse(model.state.value.choosing)
    }
}
