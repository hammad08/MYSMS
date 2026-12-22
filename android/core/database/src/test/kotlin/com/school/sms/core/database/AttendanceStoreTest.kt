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
import com.school.sms.core.network.api.SyncItem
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
import java.io.IOException
import java.time.Instant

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
                    have == null -> { stored[i.studentId] = i; accepted += SyncResultAccepted(i.clientUuid, "entry-${i.studentId}") }
                    have.clientUuid == i.clientUuid -> duplicate += SyncResultDuplicate(i.clientUuid, "entry-${i.studentId}", SyncResultDuplicateReason.SAME_CLIENT_UUID)
                    have.status == i.status -> duplicate += SyncResultDuplicate(i.clientUuid, "entry-${i.studentId}", SyncResultDuplicateReason.ALREADY_MARKED)
                    else -> conflict += SyncResultConflict(i.clientUuid, entry(i.studentId, have.status), i.status, "different_status")
                }
            }
            after()
            SyncResult(accepted, duplicate, conflict)
        }
    }
    private var store = newStore()

    private fun newStore() = AttendanceStore(db.attendance(), api, session, { scheduled++ }, DeviceId("phone"))
    private fun signIn(to: SessionStore, user: String) =
        to.signIn(TokenPair("a", "r", TokenPairTokenType.BEARER, 1, Me(user, user, null, Role.TEACHER, "s", "S", Language.EN, emptyList(), emptyList())))
    private fun entry(student: String, status: AttendanceStatus) =
        AttendanceEntry("entry-$student", "e", student, student, 1, DAY, status, AttendanceSource.QR, "2026-12-22T03:00:00Z", "x", "Omar", null, false, null)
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

    private companion object {
        const val SECTION = "5a"
        const val DAY = "2026-12-22"
    }
}
