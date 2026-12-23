package com.school.sms.core.network

import com.school.sms.core.network.api.*
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNotNull
import org.junit.Test
import retrofit2.create

/** The generated client against the real API: `npm run demo` in backend/, then `DEMO_API_URL=http://localhost:3000/api/v1/`. Skipped without it. */
class DemoServerTest {
    @Test fun `a term from sign-in to sent results`() = runBlocking {
        val url = System.getenv("DEMO_API_URL")
        assumeNotNull(url)
        val store = MemoryTokens()
        val retrofit = createRetrofit(url.toHttpUrl(), store)
        val auth = retrofit.create<AuthApi>()
        suspend fun signIn(who: String): Me = auth.login(LoginRequest("$who@demo.test", "demo-password")).also { store.tokens = it.tokens() }.user

        assertEquals(Role.GATE, signIn("gate").role)
        assertEquals(1, signIn("teacher").assignments.size)
        assertEquals(Role.ADMIN, signIn("admin").role)
        // An expired token is replaced without the caller noticing.
        store.tokens = store.tokens!!.copy(access = "expired")
        assertEquals("Demo Admin", auth.getMe().name)

        val session = retrofit.create<SessionsApi>().listSessions().data.single()
        val five = retrofit.create<ClassesApi>().listSchoolClasses(sessionId = session.id).data.first { it.name == "Class 5" }
        val section = retrofit.create<SectionsApi>().listSections(classId = five.id).data.first { it.name == "A" }
        val students = retrofit.create<StudentsApi>()
        val kids = students.listStudents(sectionId = section.id).data
        assertEquals(7, kids.size)
        students.getStudent(kids[0].id)
        students.updateStudent(kids[0].id, StudentPatch(rollNo = Clearable(null)))
        assertEquals(null, students.getStudent(kids[0].id).enrollment.rollNo)

        val exams = retrofit.create<ExamsApi>()
        val sheet = exams.getMarks(section.id, 1)
        if (!sheet.locked) {
            val results = retrofit.create<ResultsApi>()
            assertEquals(null, results.getSectionResults(section.id, 3).students.first().percentage)
            assertEquals(emptyList<Any>(), exams.putMarks(MarksBulkUpdate(section.id, 1, sheet.students.flatMap { s -> sheet.subjects.map { MarkEntry(s.enrollmentId, it.classSubjectId, (it.maxMarks!!.toBigDecimal() * "0.8".toBigDecimal()).setScale(2).toPlainString(), false) } })).rejected)
            assertEquals("80.00", results.getSectionResults(section.id, 1).students.first().percentage)
        }
        val messaging = retrofit.create<MessagingApi>()
        val request = ResultSendRequest(sessionId = session.id, sectionId = section.id, termNo = 1, confirmLock = true)
        messaging.previewResultMessages(ResultSendPreviewRequest(session.id, section.id, 1)).recipients.also { assertEquals(7, it.size) }
        val sent = messaging.sendResultMessages(request)
        assertEquals(7, sent.queued + sent.skipped + sent.duplicates)
        assertTrue(messaging.listMessageBatches(kind = MessageKind.RESULT).data.any { it.id == sent.batchId })
        assertEquals(MessageStatus.SKIPPED, messaging.listMessages(status = MessageStatus.SKIPPED).data.first().status)

        val pdf = retrofit.create<ResultsApi>().getStudentResultPdf(kids[0].id, 1).bytes()
        assertArrayEquals("%PDF".toByteArray(), pdf.copyOf(4))
        val refused = (apiCall { retrofit.create<SchoolsApi>().listSchools() } as ApiResult.Failure).error as ApiFailure.Refused
        assertEquals(ErrorCode.FORBIDDEN, refused.code)
    }
}
