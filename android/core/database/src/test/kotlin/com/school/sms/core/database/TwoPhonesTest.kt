package com.school.sms.core.database

import android.app.Application
import androidx.room.Room
import com.school.sms.core.network.SecretStore
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.AttendanceApi
import com.school.sms.core.network.api.AttendanceEntry
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.AttendanceStatus.ABSENT
import com.school.sms.core.network.api.AttendanceStatus.LATE
import com.school.sms.core.network.api.AttendanceStatus.LEAVE
import com.school.sms.core.network.api.AttendanceStatus.PRESENT
import com.school.sms.core.network.api.CorrectionRequest
import com.school.sms.core.network.api.DiaryApi
import com.school.sms.core.network.api.DiaryCreate
import com.school.sms.core.network.api.DiaryEntry
import com.school.sms.core.network.api.DiaryEntryPage
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.DiaryLineWrite
import com.school.sms.core.network.api.DiaryPatch
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.MarkEntryView
import com.school.sms.core.network.api.MarksBulkUpdate
import com.school.sms.core.network.api.MarksSaveResult
import com.school.sms.core.network.api.MarksSaveResultRejected
import com.school.sms.core.network.api.MarksSaveResultRejectedCurrent
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.api.ReviewList
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.TeacherAssignment
import com.school.sms.core.network.api.TokenPair
import com.school.sms.core.network.api.TokenPairTokenType
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

private const val DAY = "2026-12-22"

/** One school, and phones that go on and off line. The school behaves as backend/src/marks, diary and attendance do. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class TwoPhonesTest {
    private class School {
        val marks = mutableMapOf<String, Pair<String, String>>() // child to mark and who wrote it
        var locked = false
        var diary: DiaryEntry? = null
        val attendance = mutableMapOf("ali" to PRESENT)
        val correctedByAdmin = mutableSetOf<String>()
        val written = mutableListOf<String>()
    }

    private enum class Net { ON, OFF, ANSWER_LOST }

    private inner class Phone(val user: String, role: Role = Role.TEACHER, subject: String? = null) {
        val file = "$user.db"
        val db = Room.databaseBuilder(RuntimeEnvironment.getApplication(), SchoolDatabase::class.java, file).allowMainThreadQueries().build()
        var net = Net.OFF
        val session = SessionStore(object : SecretStore {
            override fun read(): String? = null
            override fun write(value: String?) = Unit
        }).also { it.signIn(TokenPair("a", "r", TokenPairTokenType.BEARER, 1, Me(user, user, null, role, "s", "S", Language.EN, emptyList(), listOf(TeacherAssignment("x", user, null, "5a", "5-A", subject, subject))))) }

        private suspend fun <T> call(work: () -> T): T {
            if (net == Net.OFF) throw IOException()
            return work().also { if (net == Net.ANSWER_LOST) throw IOException() }
        }

        val exams = mockk<ExamsApi> {
            coEvery { putMarks(any()) } coAnswers {
                val body = firstArg<MarksBulkUpdate>()
                call {
                    if (school.locked) throw refusal(409, "locked")
                    val rejected = body.entries.mapNotNull { e ->
                        val now = school.marks[e.enrollmentId]
                        val current = now?.first ?: MarkText.NONE
                        val new = MarkText.of(e.obtained, e.isAbsent)
                        when {
                            new == current -> null
                            MarkText.of(e.base!!.obtained, e.base!!.isAbsent) != current -> MarksSaveResultRejected(e.enrollmentId, e.classSubjectId, "stale", "", MarksSaveResultRejectedCurrent(now?.first?.takeIf { it != "a" }, current == "a", now?.second))
                            else -> null.also { school.written += "${e.enrollmentId} $new"; if (new == MarkText.NONE) school.marks.remove(e.enrollmentId) else school.marks[e.enrollmentId] = new to user }
                        }
                    }
                    MarksSaveResult(body.entries.size - rejected.size, rejected, 0)
                }
            }
            coEvery { getMarks("5a", 1) } coAnswers { call { sheet() } }
        }
        val diaryApi = mockk<DiaryApi> {
            coEvery { listDiary(any(), any(), any(), any(), any(), any()) } coAnswers { call { DiaryEntryPage(listOfNotNull(school.diary), Pagination(1, 200, 1, 1)) } }
            coEvery { createDiary(any()) } coAnswers { val b = firstArg<DiaryCreate>(); call { if (school.diary != null) throw refusal(409, "conflict"); entry(1, b.lines).also { school.diary = it } } }
            coEvery { updateDiary(any(), any()) } coAnswers {
                val b = secondArg<DiaryPatch>()
                call {
                    val now = school.diary ?: throw refusal(404, "not_found")
                    if (b.baseVersion != now.version) throw refusal(409, "conflict")
                    val own = (session.state.value as com.school.sms.core.network.SessionState.SignedIn).me.subjectsIn("5a")
                    val others = now.lines.filter { own != null && it.subjectId !in own }.map { DiaryLineWrite(it.subjectId, it.homework) }
                    entry(now.version + 1, others + b.lines).also { school.diary = it }
                }
            }
            coEvery { deleteDiary(any()) } coAnswers { call { school.diary = null } }
        }
        val attendanceApi = mockk<AttendanceApi> {
            coEvery { correctAttendance(any(), any()) } coAnswers {
                val b = secondArg<CorrectionRequest>()
                call {
                    val now = school.attendance.getValue("ali")
                    if ("ali" in school.correctedByAdmin && role != Role.ADMIN) throw refusal(403, "forbidden")
                    if (now != b.baseStatus && now != b.status) throw refusal(409, "conflict")
                    school.attendance["ali"] = b.status
                    present(b.status)
                }
            }
            coEvery { getAttendanceReview("5a", DAY) } coAnswers { call { ReviewList("5a", DAY, school.attendance.values.map(::present), emptyList(), true) } }
        }
        val marks = MarksStore(db.changes(), exams, session) { }
        val diary = DiaryStore(db.changes(), diaryApi, session) { }
        val attendance = AttendanceStore(db.attendance(), attendanceApi, session, { }, DeviceId(user)) { emptyList() }

        suspend fun online(net: Net = Net.ON) = run { this.net = net; listOf(marks.upload(), diary.upload(), attendance.upload()).also { this.net = Net.OFF } }
        suspend fun enter(child: String, value: String, shown: String = "") = marks.save(MarkBox("5a", 1, "ma", child, child, child, 1, "Maths", "5-A"), value, shown)
        suspend fun write(subject: String, text: String?, shown: String? = null) = diary.save("5a", "5-A", DAY, subject, subject, text?.let { Homework(it) }, shown?.let { Homework(it) })
        suspend fun markRows() = marks.changes.first()
        suspend fun homework() = diary.changes.first()
        suspend fun ali() = attendance.day("5a", DAY)!!.children.single()
    }

    private val school = School()
    private val phones = mutableListOf<Phone>()
    private fun phone(user: String, role: Role = Role.TEACHER, subject: String? = null) = Phone(user, role, subject).also { phones += it }

    private fun refusal(status: Int, code: String) = HttpException(Response.error<Any>(status, """{"error":{"code":"$code","message":"No","details":[]}}""".toResponseBody()))
    private fun sheet() = MarksSheet("5a", 1, school.locked, emptyList(), emptyList(), school.marks.map { (c, m) -> MarkEntryView(c, "ma", m.first.takeIf { it != "a" }, m.first == "a", m.second, "2026-12-22T03:00:00Z") }, 0, 33)
    private fun entry(version: Int, lines: List<DiaryLineWrite>) = DiaryEntry("d", "5a", "5-A", DAY, lines.map { DiaryLine(it.subjectId, it.subjectId, it.homework, it.notes?.value, it.deadline?.value) }, version, null, "x", "2026-12-22T03:00:00Z")
    private fun present(status: AttendanceStatus) = AttendanceEntry("entry-ali", "e", "ali", "Ali", 1, DAY, status, AttendanceSource.MANUAL, "2026-12-22T03:00:00Z", "x", "Omar", null, false, null, null)

    @After fun close() = phones.forEach { it.db.close(); RuntimeEnvironment.getApplication().deleteDatabase(it.file) }

    @Test fun `marks of two teachers all arrive, whoever is online first`() = runBlocking {
        val nadia = phone("nadia"); val omar = phone("omar")
        nadia.enter("ali", "42"); nadia.enter("sana", "a")
        omar.enter("hira", "30.5"); omar.enter("ali", "42")
        assertEquals(UploadOutcome.OFFLINE, nadia.marks.upload())
        omar.online(); nadia.online()
        assertEquals(mapOf("ali" to "42", "sana" to "a", "hira" to "30.5"), school.marks.mapValues { it.value.first })
        assertEquals(0, nadia.markRows().size + omar.markRows().size) // the same mark twice is no difference
        nadia.online()
        assertEquals(3, school.written.size)
    }

    @Test fun `two different marks for one child are both shown until a person has chosen`() = runBlocking {
        val nadia = phone("nadia"); val omar = phone("omar")
        nadia.enter("ali", "42"); omar.enter("ali", "35")
        omar.online(); nadia.online()
        assertEquals("35", school.marks["ali"]!!.first)
        val row = nadia.markRows().single()
        assertEquals(listOf(ChangeState.DIFFERS, "42", "35", "omar"), listOf(row.state, row.value, row.theirs, row.theirName))
        nadia.online()
        assertEquals("35", school.marks["ali"]!!.first) // nothing happens by itself

        nadia.marks.insist(row)
        nadia.online()
        assertEquals("42", school.marks["ali"]!!.first)
        assertTrue(nadia.markRows().isEmpty())
    }

    @Test fun `choosing the other mark asks again when it changed once more`() = runBlocking {
        val nadia = phone("nadia"); val omar = phone("omar")
        nadia.enter("ali", "42"); omar.enter("ali", "35")
        omar.online(); nadia.online()
        nadia.marks.insist(nadia.markRows().single())
        omar.enter("ali", "36", "35"); omar.online(); nadia.online()
        assertEquals("36", nadia.markRows().single().theirs)
        nadia.marks.drop(nadia.markRows().single())
        nadia.online()
        assertEquals("36", school.marks["ali"]!!.first)
    }

    @Test fun `a lost answer is neither a second mark nor a difference with oneself`() = runBlocking {
        val nadia = phone("nadia")
        nadia.enter("ali", "42")
        nadia.online(Net.ANSWER_LOST)
        assertEquals("42", school.marks["ali"]!!.first)
        nadia.enter("ali", "43") // corrected before the phone ever heard that 42 had arrived
        nadia.online()
        assertEquals("43", school.marks["ali"]!!.first)
        assertTrue(nadia.markRows().isEmpty())
        // Back to what it was before, although the server may have the mark in between.
        nadia.enter("ali", "44", "43"); nadia.online(Net.ANSWER_LOST); nadia.enter("ali", "43", "44"); nadia.online()
        assertEquals("43", school.marks["ali"]!!.first)
    }

    @Test fun `marks for a term that was locked meanwhile are kept and shown, and can go again later`() = runBlocking {
        val nadia = phone("nadia")
        nadia.enter("ali", "42")
        school.locked = true
        nadia.online()
        assertEquals("locked", nadia.markRows().single().problem)
        assertTrue(school.marks.isEmpty())
        school.locked = false
        nadia.marks.insist(nadia.markRows().single()); nadia.online()
        assertEquals("42", school.marks["ali"]!!.first)
    }

    @Test fun `a mark that is typed and taken back leaves nothing to send`() = runBlocking {
        val nadia = phone("nadia")
        nadia.enter("ali", "42"); nadia.enter("ali", "", "42")
        assertTrue(nadia.markRows().isEmpty())
    }

    @Test fun `homework of different subjects is put together`() = runBlocking {
        val nadia = phone("nadia", subject = "ma"); val omar = phone("omar", subject = "en"); val admin = phone("admin", Role.ADMIN)
        nadia.write("ma", "Exercise 4"); omar.write("en", "Essay"); admin.write("ur", "Read")
        omar.online(); admin.online(Net.ANSWER_LOST); nadia.online(); admin.online()
        assertEquals(setOf("Essay", "Exercise 4", "Read"), school.diary!!.lines.map { it.homework }.toSet())
        assertEquals(0, nadia.homework().size + omar.homework().size + admin.homework().size)
    }

    @Test fun `different homework for one subject is chosen by a person, also when it was taken out`() = runBlocking {
        val nadia = phone("nadia", subject = "ma"); val omar = phone("omar", subject = "ma")
        nadia.write("ma", "Exercise 4"); omar.write("ma", "Exercise 5")
        omar.online(); nadia.online()
        val row = nadia.homework().single()
        assertEquals("Exercise 5" to "Exercise 4", row.theirHomework!!.homework to row.mine!!.homework)
        assertEquals("Exercise 5", school.diary!!.lines.single().homework)
        nadia.diary.insist(row); nadia.online()
        assertEquals("Exercise 4", school.diary!!.lines.single().homework)

        omar.write("ma", null, "Exercise 4"); nadia.write("ma", "Exercise 6", "Exercise 4")
        omar.online(); nadia.online()
        assertNull(school.diary)
        assertNull(nadia.homework().single().theirHomework)
        assertEquals(ChangeState.DIFFERS, nadia.homework().single().state)
    }

    @Test fun `homework shows at once in the diary of the phone that wrote it`() = runBlocking {
        val nadia = phone("nadia")
        nadia.write("ma", "Exercise 4")
        val old = entry(3, listOf(DiaryLineWrite("en", "Essay")))
        assertEquals(listOf("en", "ma"), old.with(nadia.homework(), "5a", DAY)!!.lines.map { it.subjectId })
        assertEquals("Exercise 4", null.with(nadia.homework(), "5a", DAY)!!.lines.single().homework)
        assertNull(null.with(nadia.homework(), "5a", "2026-12-23"))
    }

    @Test fun `a corrected entry is shown at once and arrives later, once`() = runBlocking {
        val nadia = phone("nadia")
        nadia.net = Net.ON; nadia.attendance.refreshDay("5a", DAY); nadia.net = Net.OFF
        nadia.attendance.change(nadia.ali(), LATE, "Came at nine")
        assertEquals(LATE, nadia.ali().known!!.status)
        nadia.online(Net.ANSWER_LOST)
        assertEquals(LATE, school.attendance["ali"])
        nadia.attendance.change(nadia.ali(), LEAVE, "Had a letter")
        nadia.online()
        assertEquals(LEAVE, school.attendance["ali"])
        assertTrue(nadia.attendance.corrections.first().isEmpty())
        assertEquals(LEAVE, nadia.ali().known!!.status)
    }

    @Test fun `a correction does not undo what somebody else corrected meanwhile`() = runBlocking {
        val nadia = phone("nadia"); val admin = phone("admin", Role.ADMIN)
        for (p in listOf(nadia, admin)) { p.net = Net.ON; p.attendance.refreshDay("5a", DAY); p.net = Net.OFF }
        nadia.attendance.change(nadia.ali(), LATE, "Came at nine")
        admin.attendance.change(admin.ali(), ABSENT, "Parent called"); admin.online()
        nadia.online()
        assertEquals(ABSENT, school.attendance["ali"])
        assertEquals("changed_meanwhile", nadia.attendance.corrections.first().single().problem)
        assertEquals(ABSENT, nadia.ali().known!!.status)
        school.correctedByAdmin += "ali"
        nadia.attendance.change(nadia.ali(), LATE, "Came at nine"); nadia.online()
        assertEquals("not_allowed", nadia.attendance.corrections.first().single().problem)
    }

    @Test fun `attendance that waits in the file of an older version moves into the new one`() = runBlocking {
        val context = RuntimeEnvironment.getApplication()
        val row = WaitingEntry("u1", "nadia", "ali", DAY, "5a", LATE, "2026-12-22T03:00:00Z", 1, "Ali", source = AttendanceSource.QR, token = "card")
        Room.databaseBuilder(context, SchoolDatabase::class.java, "old.db").build().let { old ->
            old.attendance().save(listOf(row), DayToSave("nadia", "5a", DAY, "2026-12-22T03:00:00Z"))
            old.close()
        }
        val nadia = phone("nadia")
        moveOldFile(context, "old.db", nadia.db)
        assertEquals(listOf(row), nadia.attendance.waiting.first())
        assertEquals(1, nadia.db.attendance().daysToSave("nadia").size)
        assertFalse(context.getDatabasePath("old.db").exists())
        moveOldFile(context, "old.db", nadia.db) // every later start
        assertEquals(1, nadia.attendance.waiting.first().size)
    }
}
