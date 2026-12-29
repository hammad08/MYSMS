package com.school.sms.core.database

import androidx.room.Room
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.SecretStore
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.Audience
import com.school.sms.core.network.api.AudienceType
import com.school.sms.core.network.api.DiaryApi
import com.school.sms.core.network.api.DiaryEntry
import com.school.sms.core.network.api.DiaryEntryPage
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.DiarySendRequest
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.MessagingApi
import com.school.sms.core.network.api.Notice
import com.school.sms.core.network.api.NoticePreview
import com.school.sms.core.network.api.NoticePreviewCounts
import com.school.sms.core.network.api.NoticePreviewTemplateName
import com.school.sms.core.network.api.NoticeRecipient
import com.school.sms.core.network.api.NoticeRecipientDisposition
import com.school.sms.core.network.api.NoticeStatus
import com.school.sms.core.network.api.NoticeWrite
import com.school.sms.core.network.api.NoticesApi
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.api.PublicationStatus
import com.school.sms.core.network.api.PublicationStatusStatus
import com.school.sms.core.network.api.PublishRequest
import com.school.sms.core.network.api.ResultRecipient
import com.school.sms.core.network.api.ResultRecipientBlocker
import com.school.sms.core.network.api.ResultRecipientOutcome
import com.school.sms.core.network.api.ResultRecipientPreviousSend
import com.school.sms.core.network.api.ResultRecipientResultStatus
import com.school.sms.core.network.api.ResultSendPreview
import com.school.sms.core.network.api.ResultSendPreviewCounts
import com.school.sms.core.network.api.ResultsApi
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.SendAccepted
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.network.api.TermStatusList
import com.school.sms.core.network.api.TokenPair
import com.school.sms.core.network.api.TokenPairTokenType
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

/** What waits to go to parents: it goes once, after what it is about, and only as the person saw it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SendsStoreTest {
    private val db = Room.inMemoryDatabaseBuilder(RuntimeEnvironment.getApplication(), SchoolDatabase::class.java).allowMainThreadQueries().build()
    private val session = SessionStore(object : SecretStore {
        override fun read(): String? = null
        override fun write(value: String?) = Unit
    }).also { it.signIn(TokenPair("a", "r", TokenPairTokenType.BEARER, 1, Me("u", "Sara", null, Role.ADMIN, "s", "S", Language.EN, emptyList(), emptyList()))) }
    private val exams = mockk<ExamsApi> { coEvery { listTermStatus(any()) } returns TermStatusList("5a", emptyList()) }
    private val messages = mockk<MessagingApi>()
    private val results = mockk<ResultsApi>(relaxed = true)
    private val notices = mockk<NoticesApi>()
    private val diary = mockk<DiaryApi>()
    private val store = SendsStore(db.sends(), db.changes(), session, { }, exams, messages, notices, diary, results, db.answers())
    @After fun close() = db.close()

    private suspend fun problems() = store.steps.first().map { it.problem }
    private fun refusal(status: Int) = HttpException(Response.error<Any>(status, """{"error":{"code":"conflict","message":"No","details":[]}}""".toResponseBody()))
    private fun child(id: String) = StudentSummary(id, id, id, null, "Class 5", "A", "5a", 1, true, "****4567")

    // ------------------------------------------------------------- results

    private val got = mutableSetOf<String>()
    private var percentages = mutableMapOf("ali" to "80.00", "sana" to "91.00")
    private fun results() = ResultSendPreview("5a", 1, false, true, percentages.map { (id, p) ->
        val blockers = if (id in got) listOf(ResultRecipientBlocker.ALREADY_SENT) else emptyList()
        ResultRecipient(child(id), ResultRecipientResultStatus.COMPLETE, ResultRecipientOutcome.PASS, p, "****4567", true, true, Language.UR, blockers.isEmpty(), blockers, null, ResultRecipientPreviousSend.NONE, null)
    }, ResultSendPreviewCounts(2, 2, 0, 0, 0, 2))
    private fun shown(vararg ids: String) = ids.associateWith { shownResult("PASS", percentages.getValue(it)) }

    @Test fun `each parent gets the report once, also when the answer was lost`() = runBlocking {
        coEvery { messages.previewResultMessages(any()) } throws IOException()
        store.reports("y", "5a", 1, "5-A", shown("ali"))
        store.reports("y", "5a", 1, "5-A", shown("sana")) // the rest of the class, a little later
        assertEquals(UploadOutcome.OFFLINE, store.upload())
        assertEquals(1, store.steps.first().size)

        coEvery { messages.previewResultMessages(any()) } answers { results() }
        coEvery { messages.sendResultMessages(any()) } answers { got += "ali"; throw IOException() }
        assertEquals(UploadOutcome.OFFLINE, store.upload())
        coEvery { messages.sendResultMessages(any()) } answers { got += "sana"; SendAccepted("b", 1, 0, 0) }
        assertEquals(UploadOutcome.DONE, store.upload())
        assertEquals(emptyList<Any>(), store.steps.first())
        coVerify(exactly = 1) { messages.sendResultMessages(match { it.studentIds == Clearable(listOf("ali", "sana")) }) }
        coVerify(exactly = 1) { messages.sendResultMessages(match { it.studentIds == Clearable(listOf("sana")) }) }
        store.upload()
        coVerify(exactly = 2) { messages.sendResultMessages(any()) }
    }

    @Test fun `a result that is not the one that was shown is not sent`() = runBlocking {
        store.reports("y", "5a", 1, "5-A", shown("ali"))
        percentages["ali"] = "31.00"
        coEvery { messages.previewResultMessages(any()) } answers { results() }
        store.upload()
        assertEquals(listOf("changed"), problems())
        coVerify(exactly = 0) { messages.sendResultMessages(any()) }
        // Looked at again and sent again: the old one is forgotten.
        coEvery { messages.sendResultMessages(any()) } returns SendAccepted("b", 1, 0, 0)
        store.reports("y", "5a", 1, "5-A", shown("ali"))
        store.upload()
        assertEquals(emptyList<Any>(), problems())
    }

    @Test fun `results wait for the marks of this phone`() = runBlocking {
        val mark = MarkChange("u", "e", "ma", 1, "5a", "ali", "Ali", 1, "Maths", "5-A", "80", "", "m", "2026-12-21T05:00:00Z")
        db.changes().putMark(mark)
        coEvery { messages.previewResultMessages(any()) } answers { results() }
        coEvery { messages.sendResultMessages(any()) } returns SendAccepted("b", 1, 0, 0)
        coEvery { exams.publishResults(any()) } returns PublicationStatus(PublicationStatusStatus.PUBLISHED, 1, null, null, null)
        store.lock("5a", 1, "5-A")
        store.reports("y", "5a", 3, "5-A", shown("ali")) // the third term adds up all three
        store.upload()
        coVerify(exactly = 0) { exams.publishResults(any()); messages.previewResultMessages(any()) }
        assertEquals(2, store.steps.first().count { it.state == ChangeState.WAITING })
        db.changes().markSent("m")
        store.upload()
        coVerify(exactly = 1) { exams.publishResults(PublishRequest("5a", 1)); messages.sendResultMessages(any()) }
        assertEquals(emptyList<Any>(), problems())
    }

    @Test fun `marks that are missing at the school are entered first, then it is tried again`() = runBlocking {
        coEvery { exams.publishResults(any()) } throws refusal(422)
        store.lock("5a", 1, "5-A")
        store.upload()
        val step = store.steps.first().single()
        assertEquals("incomplete" to true, step.problem to step.canTryAgain)
        coEvery { exams.publishResults(any()) } returns PublicationStatus(PublicationStatusStatus.PUBLISHED, 1, null, null, null)
        store.again(step)
        store.upload()
        assertEquals(emptyList<Any>(), problems())
    }

    @Test fun `after a lock has arrived the phone reads the locked results, or does it later`() = runBlocking {
        fun kept(question: String) = db.answers().read("u", question) != null
        for (q in listOf("results/student/ali?term=3", "results/section/5a?term=3", Keeper.KEPT + "5a")) db.answers().write(AnswerRow("u", q, "", null, 1))
        coEvery { exams.publishResults(any()) } returns PublicationStatus(PublicationStatusStatus.PUBLISHED, 1, null, null, null)
        store.lock("5a", 3, "5-A")
        assertEquals(UploadOutcome.DONE, store.upload())
        for (term in 1..3) coVerify(exactly = 1) { results.getSectionResults("5a", term) }
        assertEquals(listOf(false, true, true), listOf(kept("results/student/ali?term=3"), kept("results/section/5a?term=3"), kept(Keeper.KEPT + "5a")))
        // The lock counts, also when there is no answer to this.
        coEvery { results.getSectionResults(any(), any()) } throws IOException()
        store.lock("5a", 1, "5-A")
        assertEquals(UploadOutcome.DONE, store.upload())
        assertEquals(emptyList<Any>(), store.steps.first())
        assertEquals(false, kept(Keeper.KEPT + "5a"))
    }

    // ------------------------------------------------------------- notices

    private val school = mutableMapOf<String, Notice>()
    private val holiday = NoticeText("Holiday", "Closed on Monday.", Language.EN, "پیر کو چھٹی ہے۔")
    private fun Notice(id: String, t: NoticeText, status: NoticeStatus = NoticeStatus.DRAFT) =
        Notice(id, t.title, t.body, t.language, status, t.other?.let { com.school.sms.core.network.api.NoticeTranslation(body = it) }, null, null, false, "u", null, null, null, null, null, null, "2026-12-21T05:00:00Z", "2026-12-21T05:00:00Z")
    private fun audience(vararg r: Pair<String, NoticeRecipientDisposition>) = NoticePreview(
        "n", NoticePreviewTemplateName.SCHOOL_NOTICE, NoticePreviewCounts(r.size, r.count { it.second == NoticeRecipientDisposition.WILL_SEND }, 0, 0, 0, 0, 0, 0), r.map { (id, d) -> NoticeRecipient(child(id), "****4567", d, null, null, null) },
    )

    @Test fun `a notice written and sent without internet is made once and sent once`() = runBlocking {
        coEvery { notices.createNotice(any()) } answers { firstArg<NoticeWrite>().let { w -> school.getOrPut(w.id!!) { Notice(w.id!!, holiday) } } }
        coEvery { notices.getNotice("n") } answers { school["n"] ?: throw refusal(404) }
        coEvery { notices.updateNotice("n", any()) } answers { Notice("n", holiday.copy(body = "Closed on Tuesday.")).also { school["n"] = it } }
        coEvery { notices.previewNoticeAudience("n", any()) } returns audience("ali" to NoticeRecipientDisposition.WILL_SEND, "sana" to NoticeRecipientDisposition.ALREADY_SENT)
        coEvery { notices.sendNotice("n", any()) } returns SendAccepted("b", 1, 0, 0)
        store.write("n", holiday, null)
        assertTrue(store.isWritten("n"))
        assertEquals(listOf(holiday), store.with(emptyList()).map { it.text() })

        // The answer is lost and the text changed before the next try.
        coEvery { notices.createNotice(any()) } answers { school["n"] = Notice("n", holiday); throw IOException() }
        store.upload()
        coEvery { notices.createNotice(any()) } answers { school.getValue("n") }
        val later = holiday.copy(body = "Closed on Tuesday.")
        store.write("n", later, holiday)
        store.notice("n", later, Audience(AudienceType.ALL), "Holiday", setOf("ali", "sana"))
        assertEquals(UploadOutcome.DONE, store.upload())
        assertEquals(emptyList<Any>(), store.steps.first())
        assertEquals("Closed on Tuesday.", school.getValue("n").body)
        coVerify(exactly = 1) { notices.sendNotice("n", match { it.confirmRecipientCount == 1 && it.audience?.audienceType == AudienceType.ALL }) }
    }

    @Test fun `a notice whose first request went out is done, also when the school refuses the second one`() = runBlocking {
        school["n"] = Notice("n", holiday)
        val will = NoticeRecipientDisposition.WILL_SEND
        var to = audience("ali" to will)
        coEvery { notices.getNotice("n") } answers { school.getValue("n") }
        coEvery { notices.previewNoticeAudience("n", any()) } answers { to }
        coEvery { notices.sendNotice("n", any()) } answers { to = audience("ali" to NoticeRecipientDisposition.ALREADY_SENT); throw refusal(409) }
        store.notice("n", holiday, Audience(AudienceType.ALL), "Holiday", setOf("ali"))
        assertEquals(UploadOutcome.DONE, store.upload())
        assertEquals(emptyList<Any>(), store.steps.first())
        // Refused for another reason: nobody has it, so a person has to look.
        to = audience("ali" to will)
        coEvery { notices.sendNotice("n", any()) } throws refusal(409)
        store.notice("n", holiday, Audience(AudienceType.ALL), "Holiday", setOf("ali"))
        store.upload()
        assertEquals(listOf("changed"), problems())
    }

    @Test fun `a notice goes to nobody whom the person was not told of, and not with another text`() = runBlocking {
        school["n"] = Notice("n", holiday)
        coEvery { notices.getNotice("n") } answers { school.getValue("n") }
        coEvery { notices.previewNoticeAudience("n", any()) } returns audience("ali" to NoticeRecipientDisposition.WILL_SEND, "new" to NoticeRecipientDisposition.WILL_SEND)
        store.notice("n", holiday, Audience(AudienceType.SECTION, Clearable("5a")), "Holiday, 5-A", setOf("ali"))
        store.upload()
        assertEquals(listOf("changed"), problems())
        school["n"] = Notice("n", holiday.copy(title = "No holiday"))
        store.notice("n", holiday, Audience(AudienceType.SECTION, Clearable("5a")), "Holiday, 5-A", setOf("ali", "new"))
        store.upload()
        assertEquals(listOf("changed"), problems())
        coVerify(exactly = 0) { notices.sendNotice(any(), any()) }
    }

    @Test fun `a notice that somebody else changed is not overwritten, and dropping it drops its send`() = runBlocking {
        school["n"] = Notice("n", holiday.copy(body = "Theirs"))
        coEvery { notices.getNotice("n") } answers { school.getValue("n") }
        store.write("n", holiday.copy(body = "Mine"), holiday)
        store.notice("n", holiday.copy(body = "Mine"), Audience(AudienceType.ALL), "Holiday", setOf("ali"))
        store.upload()
        assertEquals(listOf("changed", null), problems())
        store.drop(store.steps.first().first())
        assertEquals(emptyList<Any>(), store.steps.first())
        coVerify(exactly = 0) { notices.updateNotice(any(), any()) }
    }

    // ------------------------------------------------------------- diary

    @Test fun `a diary goes out as it was read, after its homework`() = runBlocking {
        val line = DiaryLine("ma", "Maths", "Page 4", null, null)
        var entry = DiaryEntry("d", "5a", "5-A", "2026-12-21", listOf(line), 3, null, "u", "2026-12-21T05:00:00Z")
        coEvery { diary.listDiary(any(), any(), any(), any(), any(), any()) } answers { DiaryEntryPage(listOf(entry), Pagination(1, 200, 1, 1)) }
        coEvery { diary.sendDiary("d", any()) } returns SendAccepted("b", 1, 0, 0)
        db.changes().putDiary(DiaryChange("u", "5a", "2026-12-21", "ma", "Maths", "5-A", "{}", null, "h", "2026-12-21T05:00:00Z"))
        store.diary("5a", "2026-12-21", "5-A", listOf(line))
        store.upload()
        coVerify(exactly = 0) { diary.sendDiary(any(), any()) }
        db.changes().removeDiary("h")
        store.upload()
        coVerify(exactly = 1) { diary.sendDiary("d", DiarySendRequest(version = 3)) }
        entry = entry.copy(lines = listOf(line.copy(homework = "Page 5")))
        store.diary("5a", "2026-12-21", "5-A", listOf(line))
        store.upload()
        assertEquals(listOf("changed"), problems())
    }
}
