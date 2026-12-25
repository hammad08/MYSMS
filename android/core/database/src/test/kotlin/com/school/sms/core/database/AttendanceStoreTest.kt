package com.school.sms.core.database

import android.app.Application
import androidx.room.Room
import org.robolectric.RuntimeEnvironment
import com.school.sms.core.network.SecretStore
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.AttendanceApi
import com.school.sms.core.network.api.AttendanceEntry
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.AttendanceStatus.ABSENT
import com.school.sms.core.network.api.AttendanceStatus.LATE
import com.school.sms.core.network.api.AttendanceStatus.PRESENT
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.ReviewList
import com.school.sms.core.network.api.ScanRequest
import com.school.sms.core.network.api.ScanResult
import com.school.sms.core.network.api.ScanResultResult
import com.school.sms.core.network.api.SyncItem
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.SyncRequest
import com.school.sms.core.network.api.SyncResult
import com.school.sms.core.network.api.SyncResultAccepted
import com.school.sms.core.network.api.SyncResultConflict
import com.school.sms.core.network.api.SyncResultDuplicate
import com.school.sms.core.network.api.SyncResultDuplicateReason
import com.school.sms.core.network.api.TokenPair
import com.school.sms.core.network.api.TokenPairTokenType
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import retrofit2.HttpException
import retrofit2.Response
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.time.Instant
import java.util.Base64
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class AttendanceStoreTest {
    private val context = RuntimeEnvironment.getApplication()
    private fun openDb() = Room.databaseBuilder(context, SchoolDatabase::class.java, "test.db").allowMainThreadQueries().build()
    private var db = openDb()
    private val session = SessionStore(object : SecretStore {
        override fun read(): String? = null
        override fun write(value: String?) = Unit
    }).also { signIn(it, "nadia") }
    private var scheduled = 0

    /** Behaves like the server for one class: the first entry of a child stays, a known id is a repeat. */
    private val stored = linkedMapOf<String, SyncItem>()
    private val requests = mutableListOf<List<SyncItem>>()
    private var before: suspend () -> Unit = {}
    private var after: suspend () -> Unit = {}
    private var refuse: Map<String, String> = emptyMap()
    private val api = mockk<AttendanceApi> {
        coEvery { syncAttendance(any()) } coAnswers {
            val items = firstArg<SyncRequest>().entries
            before()
            requests += items
            val accepted = mutableListOf<SyncResultAccepted>()
            val duplicate = mutableListOf<SyncResultDuplicate>()
            val conflict = mutableListOf<SyncResultConflict>()
            for (i in items) {
                val have = stored[i.studentId]
                when {
                    i.studentId in refuse -> conflict += SyncResultConflict(i.clientUuid, null, i.status, refuse.getValue(i.studentId))
                    have == null -> { stored[i.studentId] = if (i.source == AttendanceSource.QR) i.copy(status = LATE) else i; accepted += SyncResultAccepted(i.clientUuid, "entry-${i.studentId}") }
                    have.clientUuid == i.clientUuid -> duplicate += SyncResultDuplicate(i.clientUuid, "entry-${i.studentId}", SyncResultDuplicateReason.SAME_CLIENT_UUID)
                    have.status == i.status -> duplicate += SyncResultDuplicate(i.clientUuid, "entry-${i.studentId}", SyncResultDuplicateReason.ALREADY_MARKED)
                    else -> conflict += SyncResultConflict(i.clientUuid, entry(i.studentId, have.status), i.status, "different_status")
                }
            }
            after()
            SyncResult(accepted, duplicate, conflict)
        }
        coEvery { scanAttendance(any()) } coAnswers {
            val r = firstArg<ScanRequest>()
            before()
            val child = Card.read(r.token)!!.studentId
            val have = stored[child]
            if (have == null) stored[child] = SyncItem(r.clientUuid, child, r.sectionId, r.date, LATE, AttendanceSource.QR, r.scannedAt)
            after()
            ScanResult(if (have == null) ScanResultResult.MARKED else ScanResultResult.ALREADY_MARKED, null, entry(child, stored[child]!!.status), null, null)
        }
        // The server works out from the time of a scan that the child was late.
        coEvery { getAttendanceReview(SECTION, DAY) } coAnswers {
            before()
            ReviewList(SECTION, DAY, stored.values.map { entry(it.studentId, it.status) }, emptyList(), requests.flatten().any { it.source == AttendanceSource.MANUAL })
        }
    }
    private var store = newStore()

    private var newcomers = emptyList<Student>()
    private fun newStore() = AttendanceStore(db.attendance(), api, session, { scheduled++ }, DeviceId("phone"), { newcomers })
    private fun signIn(to: SessionStore, user: String) =
        to.signIn(TokenPair("a", "r", TokenPairTokenType.BEARER, 1, Me(user, user, null, if (user == "gate") Role.GATE else Role.TEACHER, SCHOOL, "S", Language.EN, emptyList(), emptyList(), lateCutoff = "08:00")))
    private fun entry(student: String, status: AttendanceStatus) =
        AttendanceEntry("entry-$student", "e", student, student, 1, DAY, status, AttendanceSource.QR, "2026-12-22T03:00:00Z", "x", "Omar", null, false, null, null)
    private suspend fun roster(vararg names: String) = db.attendance().replaceDay("nadia", SECTION, DAY, names.mapIndexed { i, n -> RosterRow("nadia", SECTION, n, i, i + 1, n) }, emptyList(), false)
    private suspend fun save(vararg marks: Pair<String, AttendanceStatus>) {
        val children = store.day(SECTION, DAY)!!.children.associateBy { it.studentId }
        store.save(SECTION, DAY, marks.associate { (name, status) -> children.getValue(name) to status }, Instant.parse("2026-12-22T03:12:00Z"))
    }
    private suspend fun waiting() = store.waiting.first()

    @After fun close() {
        db.close()
        context.deleteDatabase("test.db")
    }

    @Test fun `saved without internet, still there after a restart, uploaded once later`() = runBlocking {
        roster("ali", "sana")
        before = { throw IOException() }
        save("ali" to PRESENT, "sana" to ABSENT)
        assertEquals(1, scheduled)
        assertEquals(UploadOutcome.OFFLINE, store.upload())

        db.close()
        db = openDb()
        store = newStore()
        assertEquals(listOf(PRESENT, ABSENT), waiting().map { it.status })
        before = {}
        assertEquals(UploadOutcome.DONE, store.upload())
        assertTrue(waiting().isEmpty())
        val day = store.day(SECTION, DAY)!!
        assertTrue(day.saved)
        assertEquals(listOf("entry-ali" to PRESENT, "entry-sana" to ABSENT), day.children.map { it.known!!.entryId to it.known!!.status })
        store.upload()
        assertEquals(1, requests.size)
    }

    @Test fun `when the answer is lost the same entry is sent again, and a changed one under a new id`() = runBlocking {
        roster("ali", "sana")
        save("ali" to ABSENT, "sana" to ABSENT)
        after = { throw IOException() } // the server stored them, the phone does not know
        store.upload()
        save("ali" to ABSENT, "sana" to LATE)
        after = {}
        store.upload()
        val (first, second) = requests.map { r -> r.associateBy { it.studentId } }
        assertEquals(first["ali"]!!.clientUuid, second["ali"]!!.clientUuid)
        assertNotEquals(first["sana"]!!.clientUuid, second["sana"]!!.clientUuid)
        // Under the old id the server would have said "repeat" and the change would be lost without a word.
        assertEquals(ABSENT, store.day(SECTION, DAY)!!.children[1].known!!.status)
        assertTrue(waiting().isEmpty())
    }

    @Test fun `an entry saved again during an upload is not thrown away with the old one`() = runBlocking {
        roster("ali")
        save("ali" to ABSENT)
        var once = true
        after = { if (once) { once = false; save("ali" to LATE) } }
        store.upload()
        assertEquals(listOf(ABSENT, LATE), requests.map { it.single().status })
        assertTrue(waiting().isEmpty())
    }

    @Test fun `a refused entry is kept with the reason and not sent again, the others go through`() = runBlocking {
        roster("ali", "sana")
        refuse = mapOf("ali" to "not_enrolled")
        save("ali" to PRESENT, "sana" to PRESENT)
        assertEquals(UploadOutcome.DONE, store.upload())
        store.upload()
        assertEquals(1, requests.size)
        assertEquals("not_enrolled", waiting().single().problem)
        refuse = emptyMap()
        save("ali" to PRESENT) // saving once more tries again
        store.upload()
        assertTrue(waiting().isEmpty())
    }

    @Test fun `someone else marked the child first`() = runBlocking {
        roster("ali")
        stored["ali"] = SyncItem("other", "ali", SECTION, DAY, PRESENT, AttendanceSource.QR, "2026-12-22T03:00:00Z")
        save("ali" to LATE)
        store.upload()
        assertEquals(PRESENT, store.day(SECTION, DAY)!!.children.single().known!!.status)
        assertTrue(waiting().isEmpty())
    }

    @Test fun `one unreadable entry does not hold up the rest`() = runBlocking {
        roster("ali", "sana")
        save("ali" to PRESENT, "sana" to PRESENT)
        coEvery { api.syncAttendance(match { r -> r.entries.any { it.studentId == "ali" } }) } answers {
            throw HttpException(Response.error<Any>(422, """{"error":{"code":"validation_failed","message":"m","details":[],"request_id":"r"}}""".toResponseBody()))
        }
        assertEquals(UploadOutcome.DONE, store.upload())
        assertEquals("ali" to "invalid", waiting().single().let { it.studentId to it.problem })
        assertEquals(setOf("sana"), stored.keys)
    }

    @Test fun `the next person on the phone neither sees nor uploads it, the owner does later`() = runBlocking {
        roster("ali")
        save("ali" to ABSENT)
        session.signOut()
        store.forgetLists("nadia")
        assertEquals(UploadOutcome.SIGNED_OUT, store.upload())
        signIn(session, "omar")
        assertEquals(UploadOutcome.DONE, store.upload())
        assertTrue(waiting().isEmpty())
        assertTrue(requests.isEmpty())
        signIn(session, "nadia")
        assertNull("names stayed on the phone", store.day(SECTION, DAY))
        store.upload()
        assertEquals(ABSENT, stored["ali"]!!.status)
    }

    private fun card(student: String, school: String = SCHOOL): String {
        val b = ByteBuffer.allocate(37).put(2)
        for (id in listOf(school, student)) UUID.fromString(id).let { b.putLong(it.mostSignificantBits).putLong(it.leastSignificantBits) }
        return "SMS2." + Base64.getUrlEncoder().withoutPadding().encodeToString(b.putInt(1).array()) + ".c2ln"
    }
    private suspend fun scan(text: String, section: String? = SECTION) = store.scan(text, section, DAY, Instant.parse("2026-12-22T03:05:00Z"))

    @Test fun `a card is read, anything else is not`() {
        assertEquals(Card(SCHOOL, ALI), Card.read(card(ALI)))
        for (text in listOf("", "https://example.com", "SMS1.AAAA.BBBB", "SMS2.AAAA.BBBB", "SMS2.?.x", card(ALI).substringBeforeLast("."))) assertNull(text, Card.read(text))
    }

    @Test fun `a scan with internet shows what the server decided and is not sent again`() = runBlocking {
        roster(ALI)
        assertEquals(LATE, (scan(card(ALI)) as ScanAnswer.Marked).status)
        assertTrue(waiting().isEmpty())
        assertTrue(scan(card(ALI)) is ScanAnswer.Already)
        val day = store.day(SECTION, DAY)!!
        assertEquals(LATE, day.children.single().known!!.status)
        assertEquals("scans alone do not save the day", false, day.saved)
    }

    @Test fun `a scan without internet is late after the school's cut-off, in class and at the gate`() = runBlocking {
        roster(ALI)
        before = { throw IOException() }
        assertEquals(LATE, (scan(card(ALI)) as ScanAnswer.Marked).status) // 8:05
        assertEquals(LATE, store.day(SECTION, DAY)!!.children.single().waiting!!.status)
        signIn(session, "gate")
        assertEquals(LATE, (scan(card(SANA), section = null) as ScanAnswer.Marked).status)
        assertEquals(LATE, (scan(card(SANA), section = null) as ScanAnswer.Already).status)
        assertEquals(PRESENT, scanStatus(Instant.parse("2026-12-22T03:00:00Z"), "08:00"))
        assertEquals(LATE, scanStatus(Instant.parse("2026-12-22T03:00:00.001Z"), "08:00"))
        assertEquals(PRESENT, scanStatus(Instant.parse("2026-12-22T09:00:00Z"), null))
    }

    @Test fun `all children scanned without internet, saved, and uploaded later`() = runBlocking {
        roster(ALI, SANA)
        before = { throw IOException() }
        assertTrue((scan(card(ALI)) as ScanAnswer.Marked).onPhone)
        scan(card(SANA))
        assertTrue(scan(card(ALI)) is ScanAnswer.Already)
        store.save(SECTION, DAY, emptyMap(), Instant.parse("2026-12-22T03:12:00Z"))
        assertEquals("2026-12-22T03:12:00Z", store.day(SECTION, DAY)!!.saving)
        assertEquals(UploadOutcome.OFFLINE, store.upload())
        before = {}
        assertEquals(UploadOutcome.DONE, store.upload())
        assertEquals(listOf(card(ALI), card(SANA)), requests[0].map { it.token })
        assertEquals(listOf(AttendanceSource.MANUAL to LATE), requests[1].map { it.source to it.status }) // as the server has it, so no "marked twice"
        val day = store.day(SECTION, DAY)!!
        assertTrue(day.saved)
        assertNull(day.saving)
        assertEquals(listOf(LATE, LATE), day.children.map { it.known!!.status })
        store.upload()
        assertEquals(2, requests.size)
    }

    private fun refusal(status: Int): suspend () -> Unit = {
        throw HttpException(Response.error<Any>(status, """{"error":{"code":"forbidden","message":"m","details":[],"request_id":"r"}}""".toResponseBody()))
    }

    @Test fun `a saved day waits when the server has too many requests, and goes when the class is no longer theirs`() = runBlocking {
        roster(ALI)
        scan(card(ALI))
        store.save(SECTION, DAY, emptyMap(), Instant.parse("2026-12-22T03:12:00Z"))
        for (status in listOf(429, 409, 503)) {
            before = refusal(status)
            assertEquals(UploadOutcome.OFFLINE, store.upload())
            assertEquals("after $status", "2026-12-22T03:12:00Z", store.day(SECTION, DAY)!!.saving)
        }
        before = refusal(403)
        assertEquals(UploadOutcome.DONE, store.upload())
        assertNull(store.day(SECTION, DAY)!!.saving)
    }

    @Test fun `signed out while the server answers - the day still waits and no names are kept`() = runBlocking {
        roster(ALI)
        scan(card(ALI))
        store.save(SECTION, DAY, emptyMap(), Instant.parse("2026-12-22T03:12:00Z"))
        before = {
            session.signOut()
            store.forgetLists("nadia")
        }
        assertEquals(UploadOutcome.SIGNED_OUT, store.upload())
        before = {}
        signIn(session, "nadia")
        assertNull("names stayed on the phone", store.day(SECTION, DAY))
        assertEquals(UploadOutcome.DONE, store.upload())
        assertTrue(store.day(SECTION, DAY)!!.saved)
    }

    @Test fun `the day is saved although the server refuses the only entry made by hand`() = runBlocking {
        roster(ALI, SANA)
        scan(card(ALI))
        refuse = mapOf(SANA to "not_enrolled")
        save(SANA to ABSENT)
        assertEquals(UploadOutcome.DONE, store.upload())
        val day = store.day(SECTION, DAY)!!
        assertTrue(day.saved)
        assertNull(day.saving)
        assertEquals(LATE, stored[ALI]!!.status)
    }

    @Test fun `a scan whose answer is lost is sent again under the same id`() = runBlocking {
        roster(ALI)
        after = { throw IOException() }
        assertTrue((scan(card(ALI)) as ScanAnswer.Marked).onPhone)
        after = {}
        store.upload()
        assertEquals(stored[ALI]!!.clientUuid, requests.single().single().clientUuid)
        assertTrue(waiting().isEmpty())
    }

    @Test fun `marked absent by hand, then shows the card - here after all, and the day still counts as saved`() = runBlocking {
        roster(ALI)
        before = { throw IOException() }
        save(ALI to ABSENT)
        scan(card(ALI)) // five minutes after the cut-off
        assertEquals(LATE, waiting().single().status)
        assertEquals("2026-12-22T03:12:00Z", store.day(SECTION, DAY)!!.saving)
    }

    @Test fun `cards that are not for this class or school are refused on the spot`() = runBlocking {
        roster(ALI)
        assertEquals(ScanAnswer.Refused("wrong_school"), scan(card(ALI, school = SANA)))
        assertEquals(ScanAnswer.Refused("not_a_card"), scan("hello"))
        before = { throw IOException() }
        db.attendance().putRoster(listOf(RosterRow("nadia", "4a", SANA, 0, 1, "Sana")))
        db.attendance().putSections(listOf(SectionRow("nadia", "4a", 0, "Class 4", "A")))
        assertEquals(ScanAnswer.Refused("other_section", "Sana", "Class 4", "A"), scan(card(SANA)))
        assertTrue(waiting().isEmpty())
    }

    @Test fun `without a class the card says which one it is, with and without internet`() = runBlocking {
        roster(ALI)
        db.attendance().putSections(listOf(SectionRow("nadia", SECTION, 0, "Class 5", "A"), SectionRow("nadia", "4a", 1, "Class 4", "A")))
        db.attendance().putRoster(listOf(RosterRow("nadia", "4a", SANA, 0, 1, "Sana")))
        assertEquals("5", (scan(card(ALI), null) as ScanAnswer.Marked).section!!.className.takeLast(1))
        assertEquals("entry-$ALI", store.day(SECTION, DAY)!!.children.single().known!!.entryId)
        before = { throw IOException() }
        assertEquals("4a", (scan(card(SANA), null) as ScanAnswer.Marked).section!!.sectionId)
        assertEquals("4a", waiting().single().sectionId)
        // Somebody added this child on another phone: the server will know.
        assertNull((scan(card(SCHOOL), null) as ScanAnswer.Marked).name)
        assertEquals("", waiting().single { it.studentId == SCHOOL }.sectionId)
    }

    @Test fun `the gate phone keeps scans without a name or a class`() = runBlocking {
        signIn(session, "gate")
        before = { throw IOException() }
        assertNull((scan(card(ALI), null) as ScanAnswer.Marked).name)
        before = {}
        assertEquals(UploadOutcome.DONE, store.upload())
        assertNull(requests.single().single().sectionId)
        assertEquals(card(ALI), requests.single().single().token)
    }

    @Test fun `entries saved by the first version of the app survive the update`() = runBlocking {
        db.close()
        context.deleteDatabase("test.db")
        val schema = Json.parseToJsonElement(File("schemas/com.school.sms.core.database.SchoolDatabase/1.json").readText()).jsonObject["database"]!!.jsonObject
        context.openOrCreateDatabase("test.db", 0, null).use { old ->
            for (e in schema["entities"]!!.jsonArray.map { it.jsonObject }) {
                val name = e["tableName"]!!.jsonPrimitive.content
                old.execSQL(e["createSql"]!!.jsonPrimitive.content.replace("\${TABLE_NAME}", name))
                e["indices"]?.jsonArray?.forEach { old.execSQL(it.jsonObject["createSql"]!!.jsonPrimitive.content.replace("\${TABLE_NAME}", name)) }
            }
            schema["setupQueries"]!!.jsonArray.forEach { old.execSQL(it.jsonPrimitive.content) }
            old.execSQL("INSERT INTO waiting (clientUuid, userId, studentId, date, sectionId, status, recordedAt, studentName) VALUES ('w', 'nadia', '$ALI', '$DAY', '$SECTION', 'absent', '2026-12-22T03:12:00Z', 'Ali')")
            old.version = 1
        }
        db = openDb()
        store = newStore()
        assertEquals(AttendanceSource.MANUAL to ABSENT, waiting().single().let { it.source to it.status })
    }

    private companion object {
        const val SCHOOL = "11111111-2222-4333-8444-555555555555"
        const val ALI = "aaaaaaaa-0000-4000-8000-000000000001"
        const val SANA = "aaaaaaaa-0000-4000-8000-000000000002"
        const val SECTION = "5a"
        const val DAY = "2026-12-22"
    }
}
