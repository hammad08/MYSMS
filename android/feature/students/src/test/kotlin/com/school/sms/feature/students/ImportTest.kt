package com.school.sms.feature.students

import com.school.sms.core.database.StudentRecord
import com.school.sms.core.database.StudentStep
import com.school.sms.core.database.StudentsStore
import com.school.sms.core.network.api.SchoolClassPage
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.Enrollment
import com.school.sms.core.network.api.Gender
import com.school.sms.core.network.api.ImportApi
import com.school.sms.core.network.api.ImportCommitRequest
import com.school.sms.core.network.api.ImportCommitRequestOnExisting
import com.school.sms.core.network.api.ImportJob
import com.school.sms.core.network.api.ImportJobStatus
import com.school.sms.core.network.api.ImportPreview
import com.school.sms.core.network.api.ImportRowError
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionPage
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionPage
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentCreate
import com.school.sms.core.network.api.StudentPatch
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException
import com.school.sms.core.ui.R as UiR

@OptIn(ExperimentalCoroutinesApi::class)
class ImportTest {
    private val api = mockk<ImportApi>()
    private val store = mockk<StudentsStore>()
    private val steps = MutableStateFlow(emptyList<StudentStep>())
    private val sessions = mockk<SessionsApi>()
    private val classes = mockk<ClassesApi>()
    private val sections = mockk<SectionsApi>()
    private val model = ImportViewModel(api, store, sessions, classes, sections)
    private val room = Section("5a", "5", "5", "A", 0)

    init {
        every { store.steps } returns steps
        coEvery { store.everyone() } returns emptyList()
        coEvery { sessions.listSessions(any(), any()) } returns SessionPage(listOf(Session("y", "2026-27", "2026-04-01", "2027-03-31", true)), Pagination(1, 100, 1, 1))
        coEvery { classes.listSchoolClasses(any(), any(), "y") } returns SchoolClassPage(listOf(SchoolClass("5", "y", "5", 1)), Pagination(1, 100, 1, 1))
        coEvery { sections.listSections(any(), any(), any()) } returns SectionPage(listOf(room), Pagination(1, 100, 1, 1))
    }
    private val state get() = model.state.value
    private val preview = ImportPreview("job", "Class 5.xlsx", 5, 3, 1, 1, 3, listOf(error(4, "Class", "class_not_found", "Nine")), emptyList(), emptyList())
    private val job = ImportJob("job", "Class 5.xlsx", ImportJobStatus.COMMITTED, 5, 3, 0, 1, 1, "u", "2026-12-23T05:00:00Z", "2026-12-23T05:01:00Z")

    private fun error(row: Int, column: String, code: String, detail: String? = null) = ImportRowError(row, column, code, "from the server", detail)
    private fun refused(status: Int, code: String = "validation_failed", details: String = "") =
        HttpException(Response.error<Any>(status, """{"error":{"code":"$code","message":"m","request_id":"r","details":[$details]}}""".toResponseBody("application/json".toMediaType())))
    private fun field(name: String, code: String) = """{"field":"$name","code":"$code","message":"m"}"""

    private fun test(work: suspend TestScope.() -> Unit) = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            work()
        } finally {
            Dispatchers.resetMain()
        }
    }

    private fun TestScope.check(read: suspend () -> ByteArray? = { byteArrayOf(1, 2) }) {
        model.check("Class 5.xlsx", read)
        advanceUntilIdle()
    }

    @Test fun `a file is checked first, and added only when asked`() = test {
        val sent = slot<MultipartBody.Part>()
        coEvery { api.previewStudentImport(capture(sent)) } returns preview
        coEvery { api.commitStudentImport(any()) } returns job
        check()
        assertEquals(preview, state.preview)
        assertTrue(sent.captured.headers.toString().contains("name=\"file\"; filename=\"Class 5.xlsx\""))
        assertEquals("0102", Buffer().also { sent.captured.body.writeTo(it) }.readByteString().hex())
        coVerify(exactly = 0) { api.commitStudentImport(any()) }

        assertEquals(3 to 0, state.adding to state.updating)
        model.add()
        assertEquals(ImportWork.ADD, state.work)
        model.add() // a second tap
        advanceUntilIdle()
        coVerify(exactly = 1) { api.commitStudentImport(ImportCommitRequest("job", ImportCommitRequestOnExisting.SKIP, true)) }
        assertEquals(job, state.done)
        assertNull(state.work)
    }

    @Test fun `students who are here already are updated only by choice, and not by the choice for an earlier file`() = test {
        coEvery { api.previewStudentImport(any()) } returns preview
        coEvery { api.commitStudentImport(any()) } returns job
        check()
        model.update(true)
        assertEquals(1, state.updating)
        model.add()
        advanceUntilIdle()
        coVerify { api.commitStudentImport(ImportCommitRequest("job", ImportCommitRequestOnExisting.UPDATE, true)) }
        check()
        assertEquals(false, state.update)
        assertNull(state.done)
    }

    @Test fun `a lost answer keeps the page, so the same request can go again`() = test {
        coEvery { api.previewStudentImport(any()) } returns preview
        coEvery { api.commitStudentImport(any()) } throws IOException() andThen job
        check()
        model.add()
        advanceUntilIdle()
        assertEquals(R.string.import_no_answer, state.note?.text)
        assertEquals(preview, state.preview)
        model.update(true) // it may have worked, and then the server gives the first result whatever is chosen now
        assertEquals(false, state.update)
        model.add()
        advanceUntilIdle()
        assertEquals(job, state.done)
        assertNull(state.note)
        coVerify(exactly = 2) { api.commitStudentImport(ImportCommitRequest("job", ImportCommitRequestOnExisting.SKIP, true)) }
        check()
        model.update(true) // the file chosen again
        assertEquals(true, state.update)
    }

    @Test fun `when the school changed after the check, the file is needed again`() = test {
        coEvery { api.previewStudentImport(any()) } returns preview
        coEvery { api.commitStudentImport(any()) } throws refused(409, "conflict", field("row 3: Roll No", "roll_no_taken"))
        check()
        model.add()
        advanceUntilIdle()
        assertEquals(ImportState(note = Note(R.string.import_changed)), state)
    }

    @Test fun `says why a file cannot be used`() = test {
        suspend fun note(e: Exception): Note? {
            coEvery { api.previewStudentImport(any()) } throws e
            check()
            assertNull(state.preview)
            return state.note
        }
        assertEquals(Note(R.string.import_file_not_excel), note(refused(422, details = field("file", "not_xlsx"))))
        assertEquals(Note(R.string.import_file_unknown_column, "Bus, Colour"), note(refused(422, details = field("Bus", "unknown_column") + "," + field("Colour", "unknown_column"))))
        assertEquals(Note(R.string.import_no_session), note(refused(409, "conflict")))
        assertEquals(Note(UiR.string.ui_unexpected), note(refused(422, details = field("file", "new_reason"))))
        assertEquals(Note(R.string.import_file_too_large), note(HttpException(Response.error<Any>(413, """{"error":{"code":"validation_failed","message":"m","request_id":"r","details":[]}}""".toResponseBody()))))
    }

    @Test fun `a file that is too large or cannot be read is not sent`() = test {
        check { null }
        assertEquals(R.string.import_file_too_large, state.note?.text)
        check { throw SecurityException("no longer allowed") }
        assertEquals(R.string.import_file_unreadable, state.note?.text)
        assertNull(state.work)
        coVerify(exactly = 0) { api.previewStudentImport(any()) }
    }

    @Test fun `files to save`() = test {
        coEvery { api.downloadImportTemplate() } returns "sample".toResponseBody()
        coEvery { api.downloadImportErrors("job") } returns "problems".toResponseBody()
        coEvery { api.previewStudentImport(any()) } returns preview
        val got = mutableListOf<String>()
        model.template { got += String(it) }
        settle()
        check()
        model.problemList { got += String(it) }
        settle()
        assertEquals(listOf("sample", "problems"), got)
        model.fileSaved(false)
        assertEquals(Note(R.string.import_file_not_saved), state.note)
    }

    /** One new student, one who is here already, and one with a mistake. */
    private val ali = Student("ali", "0001", "Ali", Gender.M, "2015-03-25", Enrollment("e", "y", "5", "5", "5a", "A", null), "Raza", null, "", "+923001234567", "", false, false, null, 1, "*****-*******-1", "f", "", "", null, null, 0)
    private fun sheet(vararg rows: List<String>) = (listOf(ImportColumn.entries.filter { it.required }.map { it.title }) + rows).joinToString("") { r -> "<row>${r.joinToString("") { "<c t=\"inlineStr\"><is><t>$it</t></is></c>" }}</row>" }
        .let { zipOf(templateParts(emptyList()) + ("xl/worksheets/sheet1.xml" to "<worksheet><sheetData>$it</sheetData></worksheet>")) }
    private val file = sheet(
        listOf("Sara", "F", "1/2/2016", "5", "A", "Omar", "3520276543210", "03007654321"),
        listOf("Ali", "M", "25/3/2015", "5", "A", "Raza Khan", "3520212345671", "03001234567"),
        listOf("Umar", "M", "25/3/2015", "9", "A", "Raza", "3520212345672", "03001234567"),
    )

    private suspend fun TestScope.settle() { while (state.work != null) { Thread.sleep(5); advanceUntilIdle() } } // some work is on a real thread

    @Test fun `without internet the phone checks the file and keeps the students until they can be uploaded`() = test {
        coEvery { api.previewStudentImport(any()) } throws IOException()
        coEvery { store.everyone() } returns listOf(StudentRecord(ali))
        val added = slot<List<Pair<StudentCreate, Section>>>()
        coEvery { store.add(capture(added), any()) } returns listOf("new")
        coEvery { store.edit(any(), any(), any(), any()) } returns Unit
        check { file }
        settle()
        assertTrue(state.onPhone)
        assertEquals(listOf(3, 1, 1, 1), state.preview!!.run { listOf(totalRows, readyRows, existingRows, errorRows) })
        var csv = ""
        model.problemList { csv = String(it) }
        assertTrue(csv, "4,Class," in csv)
        model.update(true)
        model.add()
        model.add() // a second tap
        advanceUntilIdle()
        coVerify(exactly = 1) { store.add(any(), any()) }
        assertEquals("Sara" to room, added.captured.single().run { first.name to second })
        coVerify(exactly = 1) { store.edit(ali, StudentPatch(fatherName = "Raza Khan", fatherCnic = "3520212345671"), null, any()) }
        assertEquals(listOf(1, 1, 0, 1), state.done!!.run { listOf(createdRows, updatedRows, skippedRows, errorRows) })
        coVerify(exactly = 0) { api.commitStudentImport(any()) }
    }

    @Test fun `while students wait on the phone it checks the file itself, because the server has not heard of them`() = test {
        steps.value = listOf(StudentStep("u", "new", StudentStep.ADD, "Sara", "5-A", changeId = "c", at = ""))
        check { file }
        settle()
        assertTrue(state.onPhone)
        coVerify(exactly = 0) { api.previewStudentImport(any()) }
        steps.value = emptyList()
        coEvery { api.previewStudentImport(any()) } returns preview
        check { file }
        assertEquals(false, state.onPhone)
    }

    @Test fun `without internet too it says why a file cannot be used, and makes the sample file`() = test {
        coEvery { api.previewStudentImport(any()) } throws IOException()
        coEvery { api.downloadImportTemplate() } throws IOException()
        check { byteArrayOf(1, 2) }
        settle()
        assertEquals(Note(R.string.import_file_not_excel), state.note)
        check { sheet() }
        settle()
        assertEquals(Note(R.string.import_file_empty), state.note)
        var sample = byteArrayOf()
        model.template { sample = it }
        settle()
        assertEquals(sample.size, zipOf(templateParts(listOf(room))).size)
        coEvery { sessions.listSessions(any(), any()) } throws IOException() // nothing was ever kept on this phone
        check { file }
        settle()
        assertEquals(Note(UiR.string.ui_offline), state.note)
    }

    @Test fun `problems are together by row, in the order of the file`() {
        val s = ImportState(preview = preview.copy(errors = listOf(error(9, "Class", "required"), error(2, "Gender", "required"), error(9, "Section", "required"))))
        assertEquals(listOf(2 to 1, 9 to 2), s.problems.map { (row, all) -> row to all.size })
    }

    @Test fun `every problem the server knows has a text`() {
        for (code in listOf(
            "required", "too_long", "invalid", "invalid_gender", "invalid_date", "in_future", "invalid_roll_no", "invalid_cnic", "invalid_number", "invalid_choice", "cell_error", "class_not_found",
            "class_unclear", "section_not_found", "student_exists", "number_reserved", "number_taken", "twice_in_file", "opted_out", "roll_no_taken", "invalid_amount", "discount_over_fee",
        )) assertNotNull(code, error(2, "Class", code).text())
        assertNull(error(2, "Class", "a newer one").text())
        assertEquals(R.string.import_row_class, error(2, "Class", "class_not_found", "Nine").text())
        assertEquals(R.string.import_row_class_unnamed, error(2, "Class", "class_not_found").text())
        assertEquals(R.string.import_row_section_unnamed, error(2, "Section", "section_not_found").text())
        assertEquals(R.string.import_row_permission, error(2, "WhatsApp Permission", "invalid_choice").text())
        assertEquals(R.string.import_row_language, error(2, "Message Language", "invalid_choice").text())
    }
}
