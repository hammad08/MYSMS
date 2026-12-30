package com.school.sms.feature.settings

import com.school.sms.core.network.api.AdmissionNumbering
import com.school.sms.core.network.api.AuditLog
import com.school.sms.core.network.api.ClassSubjectPage
import com.school.sms.core.network.api.ClassSubjectsApi
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionPage
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.StaffApi
import com.school.sms.core.network.api.StaffUser
import com.school.sms.core.network.api.StaffUserRole
import com.school.sms.core.network.api.TeacherAssignmentPage
import com.school.sms.core.network.api.TeacherUpdate
import com.school.sms.core.network.all
import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.database.SetupStore
import io.mockk.Runs
import io.mockk.coEvery
import io.mockk.just
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException
import java.time.LocalDate
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.ui.R as UiR

@OptIn(ExperimentalCoroutinesApi::class)
class SetupTest {
    private fun day(text: String) = LocalDate.parse(text)
    private fun session(id: String, start: String, end: String, current: Boolean = false) = Session(id, id, start, end, current)

    @Test fun `a new teacher needs a name, a whole email and ten characters`() {
        assertEquals(TeacherField.entries, teacherProblems(" ", "", ""))
        assertEquals(listOf(TeacherField.PASSWORD), teacherProblems("Sana", "sana@green.example", "Sample12"))
        assertEquals(emptyList<TeacherField>(), teacherProblems("Sana", "sana.k@mail.green.example", "Sample1256"))
        for (email in listOf("sana", "sana@", "@school.com", "sana@school", "sana@school.", "sana@@school.com")) assertEquals(email, listOf(TeacherField.EMAIL), teacherProblems("Sana", email, "Sample1256"))
    }

    @Test fun `a school year is named after its dates`() {
        assertEquals("2026-27", sessionName(day("2026-04-01"), day("2027-03-31")))
        assertEquals("2099-00", sessionName(day("2099-04-01"), day("2100-03-31")))
        assertEquals("2027", sessionName(day("2027-01-01"), day("2027-12-31")))
    }

    @Test fun `the next school year follows the last one, the first starts in April`() {
        assertEquals(day("2026-04-01") to day("2027-03-31"), nextSession(emptyList(), day("2026-12-22")))
        assertEquals(day("2026-04-01") to day("2027-03-31"), nextSession(emptyList(), day("2027-02-01")))
        val old = listOf(session("b", "2026-04-01", "2027-03-31"), session("a", "2025-04-01", "2026-03-31"))
        assertEquals(day("2027-04-01") to day("2028-03-31"), nextSession(old, day("2026-12-22")))
    }

    @Test fun `one shared day is an overlap, but not with the year being changed`() {
        val all = listOf(session("a", "2026-04-01", "2027-03-31"))
        assertTrue(overlaps(all, day("2027-03-31"), day("2028-03-30"), null))
        assertFalse(overlaps(all, day("2027-04-01"), day("2028-03-31"), null))
        assertFalse(overlaps(all, day("2026-05-01"), day("2027-03-31"), "a"))
    }

    @Test fun `the next section letter`() {
        assertEquals("A", nextSection(emptyList()))
        assertEquals("C", nextSection(listOf("B", "a")))
        assertEquals("", nextSection(listOf("Rose", "Tulip")))
        assertEquals("", nextSection(listOf("Z")))
    }

    @Test fun `admission numbers look the way the choices say`() {
        val saved = AdmissionNumbering("GHS", true, 4)
        assertEquals("GHS-2026-0042", admissionNumber(saved, saved, "GHS-2026-0042", 2026))
        assertEquals("2026-00042", admissionNumber(AdmissionNumbering(null, true, 5), saved, "GHS-2026-0042", 2026))
        assertEquals("AN-001", admissionNumber(AdmissionNumbering("AN", false, 3), saved, "GHS-2026-0042", 2026))
        assertTrue(PREFIX.matches("G/H-S_1"))
        assertFalse(PREFIX.matches("G H"))
    }

    @Test fun `the log names what was changed`() {
        fun entry(before: JsonObject?, after: JsonObject?, entity: String = "class") = AuditLog("1", "s", "u", "Nadia", "$entity.update", entity, "c", before, after, null, null, "2026-12-22T09:00:00Z")
        fun named(name: String) = JsonObject(mapOf("name" to JsonPrimitive(name)))
        assertEquals("Class 5", nameOf(entry(named("Class 4"), named("Class 5")), ", ", "Term %1${'$'}d"))
        assertEquals("Class 4", nameOf(entry(named("Class 4"), null), ", ", "Term %1${'$'}d"))
        assertNull(nameOf(entry(null, JsonObject(mapOf("name" to JsonNull))), ", ", "Term %1${'$'}d"))
        fun words(vararg w: Pair<String, String>) = JsonObject(w.associate { (k, v) -> k to JsonPrimitive(v) })
        assertEquals("Class 4 B", nameOf(entry(null, words("class_name" to "Class 4", "name" to "B"), "section"), ", ", "Term %1${'$'}d"))
        assertEquals("Bilal, Class 4 B, Maths", nameOf(entry(null, words("teacher_name" to "Bilal", "section_label" to "Class 4 B", "subject_name" to "Maths"), "teacher_assignment"), ", ", "Term %1${'$'}d"))
        assertEquals("Bilal, Class 4 B", nameOf(entry(words("teacher_name" to "Bilal", "section_label" to "Class 4 B"), null, "teacher_assignment"), ", ", "Term %1${'$'}d"))
        val mark = JsonObject(words("section_label" to "Class 4 B", "subject_name" to "Maths") + ("term_no" to JsonPrimitive(2)))
        assertEquals("Class 4 B, Maths, Term 2", nameOf(entry(null, mark, "mark"), ", ", "Term %1${'$'}d"))
        assertEquals("Class 4 B, Term 2", nameOf(entry(null, JsonObject(mark - "subject_name"), "result_publication"), ", ", "Term %1${'$'}d"))
        assertNull(nameOf(entry(null, JsonObject(mapOf("term_no" to JsonPrimitive(2))), "mark"), ", ", "Term %1${'$'}d")) // written before the server noted names
    }

    private fun refused(status: Int) = HttpException(Response.error<Unit>(status, """{"error":{"code":"conflict","message":"x","details":[],"request_id":"r"}}""".toResponseBody()))

    @Test fun `one switch changes one permission, whatever another admin did meanwhile`() = runTest {
        Dispatchers.setMain(UnconfinedTestDispatcher(testScheduler))
        try {
            val end = Pagination(1, 200, 0, 0)
            val sara = StaffUser("t", "Sara", null, null, StaffUserRole.TEACHER, Language.EN, true, "2026-04-01T04:00:00Z", true, false, false)
            val staff = mockk<StaffApi> {
                coEvery { getTeacher("t") } returns sara
                coEvery { listTeacherAssignments(any(), any(), userId = any()) } returns TeacherAssignmentPage(emptyList(), end)
            }
            val sessions = mockk<SessionsApi> { coEvery { listSessions(any(), any()) } returns SessionPage(emptyList(), end) }
            val subjects = mockk<ClassSubjectsApi> { coEvery { listClassSubjects(any(), any()) } returns ClassSubjectPage(emptyList(), end) }
            val setup = mockk<SetupStore> { coEvery { save(*anyVararg(), at = any()) } just Runs }
            val model = TeacherViewModel(SavedStateHandle(mapOf(TeacherViewModel.ID to "t")), sessions, mockk(), mockk(), subjects, staff, setup)
            model.refresh()
            assertEquals(MaySend(results = true), model.state.value.data?.teacher?.maySend)
            model.allowSending(MaySend(results = true, diary = true))
            coVerify(exactly = 1) { setup.save(match { it.id == "t" && it.body == buildJsonObject { put("can_send_diary", true) } && it.base == buildJsonObject { put("can_send_diary", false) } }, at = any()) }
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test fun `a refused change says why, and the list is read again after every change`() = runTest {
        Dispatchers.setMain(UnconfinedTestDispatcher(testScheduler))
        try {
            val api = mockk<SessionsApi>()
            val setup = mockk<SetupStore>()
            var rows = listOf(session("a", "2026-04-01", "2027-03-31", true))
            coEvery { api.listSessions(any(), any()) } answers { SessionPage(rows, Pagination(1, 200, rows.size, 1)) }
            val model = SessionsViewModel(api, setup)
            model.refresh()
            assertEquals(rows, model.state.value.data)

            coEvery { setup.save(any(), at = any()) } throws refused(409)
            var closed = false
            model.delete("a") { closed = true }
            assertEquals(R.string.session_in_use, model.state.value.message)
            assertFalse(closed || model.state.value.busy)

            coEvery { setup.save(any(), at = any()) } throws IOException()
            model.delete("a") { closed = true }
            assertEquals(UiR.string.ui_offline, model.state.value.message)

            coEvery { setup.save(any(), at = any()) } answers { rows = listOf(rows[0].copy(name = "new")) }
            model.makeCurrent("a") { closed = true }
            assertTrue(closed)
            assertEquals("new", model.state.value.data!!.single().name)
            assertNull(model.state.value.message)
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test fun `every page of a list is read`() = runTest {
        assertEquals(listOf(1, 2, 3), all({ it }, { listOf(it) }, { Pagination(it, 1, 3, 3) }))
    }
}
