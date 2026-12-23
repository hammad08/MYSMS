package com.school.sms.feature.whatsapp

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.Audience
import com.school.sms.core.network.api.AudienceType
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Message
import com.school.sms.core.network.api.MessageKind
import com.school.sms.core.network.api.MessagePage
import com.school.sms.core.network.api.MessageStatus
import com.school.sms.core.network.api.MessagingApi
import com.school.sms.core.network.api.Notice
import com.school.sms.core.network.api.NoticePage
import com.school.sms.core.network.api.NoticePreview
import com.school.sms.core.network.api.NoticePreviewCounts
import com.school.sms.core.network.api.NoticePreviewTemplateName
import com.school.sms.core.network.api.NoticeSendRequest
import com.school.sms.core.network.api.NoticeStatus
import com.school.sms.core.network.api.NoticeTranslation
import com.school.sms.core.network.api.NoticesApi
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.api.ResultRecipient
import com.school.sms.core.network.api.ResultRecipientBlocker
import com.school.sms.core.network.api.ResultRecipientOutcome
import com.school.sms.core.network.api.ResultRecipientPreviousSend
import com.school.sms.core.network.api.ResultRecipientResultStatus
import com.school.sms.core.network.api.ResultSendPreview
import com.school.sms.core.network.api.ResultSendPreviewCounts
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
import com.school.sms.core.network.api.StudentSummary
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.File
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class SendingTest {
    private val dispatcher = StandardTestDispatcher()
    @Before fun main() = Dispatchers.setMain(dispatcher)
    @After fun reset() = Dispatchers.resetMain()

    private val one = Pagination(1, 200, 1, 1)
    private val sessions = mockk<SessionsApi> { coEvery { listSessions(any(), any()) } returns SessionPage(listOf(Session("y0", "2025-26", "2025-04-01", "2026-03-31", false), Session("y", "2026-27", "2026-04-01", "2027-03-31", true)), one) }
    private val classes = mockk<ClassesApi> { coEvery { listSchoolClasses(any(), any(), any()) } returns SchoolClassPage(listOf(SchoolClass("5", "y", "Class 5", 1)), one) }
    private val room = Section("5A", "5", "Class 5", "A", 3)
    private val sections = mockk<SectionsApi> { coEvery { listSections(any(), any()) } returns SectionPage(listOf(room), one) }
    private val messages = mockk<MessagingApi>()

    private fun child(id: String) = StudentSummary(id, "2026-$id", id, "Class 5", "A", "5A", 1, true, "********4567")
    private fun recipient(id: String, vararg blockers: ResultRecipientBlocker, number: String = "********4567", agreed: Boolean = true) = ResultRecipient(
        child(id), if (ResultRecipientBlocker.INCOMPLETE_MARKS in blockers) ResultRecipientResultStatus.INCOMPLETE else ResultRecipientResultStatus.COMPLETE, ResultRecipientOutcome.PASS, "84.00", number, agreed, true, Language.UR,
        blockers.isEmpty(), blockers.toList(), null, ResultRecipientPreviousSend.NONE, "m$id",
    )
    private fun preview(vararg r: ResultRecipient) = ResultSendPreview("5A", 1, false, true, r.toList(), ResultSendPreviewCounts(r.size, 0, 0, 0, 0, 0))
    private fun message(status: MessageStatus, code: String?, id: String = "m1") =
        Message(id, "b", "s", "Ayesha", null, MessageKind.RESULT, status, "result_report", Language.EN, "********4567", 1, code, null, null, null, null, "2026-12-21T05:00:00Z", "2026-12-21T05:00:00Z")
    private fun refusal(status: Int) = HttpException(Response.error<Any>(status, """{"error":{"code":"conflict","message":"no","details":[],"request_id":"r"}}""".toResponseBody()))

    @Test fun `the wording is the server's`() {
        val server = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "backend/src/whatsapp/templates.registry.ts") }.first { it.exists() }.readText()
        for (text in with(MessageTexts) { listOf(RESULT_EN, RESULT_UR, NOTICE_EN, NOTICE_UR, NOTICE_PDF_EN, NOTICE_PDF_UR, FOOTER_EN, FOOTER_UR) })
            assertTrue(text, "'${text.replace("\n", "\\n")}'" in server)
        assertEquals(
            "Dear Parent, this is Al-Noor. The Term 1 result of Ayesha (Class 5, Section A) is ready. Result: FAIL. Overall percentage: 38.00%. The detailed result report is attached as a PDF. Thank you.",
            MessageTexts.result(Language.EN, "Al-Noor", 1, "Ayesha", "Class 5", "A", false, "38.00"),
        )
        assertTrue("Title: Fees \$5 {{3}}\n\nTwo lines\n" in MessageTexts.notice(Language.EN, "Al-Noor", "Fees \$5 {{3}}", "Two\n\n  lines", false))
    }

    @Test fun `a number that is not on WhatsApp is changed, not tried again`() {
        val failed = message(MessageStatus.FAILED, "INVALID_NUMBER")
        assertEquals(Fix.CHANGE_NUMBER, failed.trouble()?.fix)
        assertEquals(Fix.CHANGE_NUMBER, message(MessageStatus.FAILED, "META_131026").trouble(Contact("********4567", true))?.fix)
        assertEquals(Trouble.NUMBER_CHANGED, failed.trouble(Contact("********1111", true)))
        assertEquals(Trouble.NOT_AGREED, failed.trouble(Contact("********1111", false)))
        assertEquals(Fix.RETRY_ANYWAY, message(MessageStatus.FAILED, "DELIVERY_UNKNOWN").trouble()?.fix)
        assertEquals(Trouble.NOT_DELIVERED, message(MessageStatus.FAILED, "SOMETHING_NEW").trouble())
        assertNull(message(MessageStatus.PENDING, "RATE_LIMITED").trouble()) // the server is still trying
        assertEquals(Trouble.NO_NUMBER, recipient("1", ResultRecipientBlocker.INVALID_NUMBER, number = "****").trouble(null))
        assertEquals(Trouble.WRONG_NUMBER, recipient("1", ResultRecipientBlocker.INVALID_NUMBER).trouble(null))
        assertNull(recipient("1", ResultRecipientBlocker.NO_CONSENT, ResultRecipientBlocker.ALREADY_SENT).trouble(null))
    }

    private fun reports(vararg chosen: Pair<String, String>) = SendReportsViewModel(SavedStateHandle(mapOf(*chosen)), messages, sessions, classes, sections)
    private fun SendReportsViewModel.choose() { section(room); term(1) }

    @Test fun `only what was shown and ticked is sent, and those left out are named for the record`() = runTest(dispatcher) {
        coEvery { messages.previewResultMessages(any()) } returns preview(
            recipient("a"), recipient("b"), recipient("noConsent", ResultRecipientBlocker.NO_CONSENT), recipient("sent", ResultRecipientBlocker.ALREADY_SENT), recipient("noMarks", ResultRecipientBlocker.INCOMPLETE_MARKS, ResultRecipientBlocker.NO_CONSENT),
        )
        coEvery { messages.sendResultMessages(any()) } returns SendAccepted("batch", 1, 1, 0)
        val model = reports()
        model.refresh(); advanceUntilIdle()
        assertEquals("y", model.state.value.session?.id)
        model.choose(); advanceUntilIdle()
        model.toggle("b")
        var batch: String? = null
        model.send { batch = it }; advanceUntilIdle()
        assertNull("sent without the check step", batch)
        model.check(true)
        model.send { batch = it }
        model.send { batch = "twice" } // a double tap
        advanceUntilIdle()
        assertEquals("batch", batch)
        coVerify(exactly = 1) { messages.sendResultMessages(match { it.studentIds == Clearable(listOf("a", "noConsent")) && it.confirmLock && it.termNo == 1 && it.sessionId == "y" }) }
    }

    @Test fun `without an answer the list is read again before anything can be sent again`() = runTest(dispatcher) {
        var arrived = false
        coEvery { messages.previewResultMessages(any()) } answers { if (arrived) preview(recipient("a", ResultRecipientBlocker.ALREADY_SENT)) else preview(recipient("a")) }
        coEvery { messages.sendResultMessages(any()) } answers { arrived = true; throw IOException() }
        val model = reports()
        model.refresh(); advanceUntilIdle()
        model.choose(); advanceUntilIdle()
        model.check(true)
        model.send { throw AssertionError("not known to be sent") }; advanceUntilIdle()
        val s = model.state.value
        assertEquals(R.string.wa_all_have_it, s.message)
        assertFalse(s.checking)
        assertEquals(0 to 1, s.chosen.size to s.alreadySent.size)

        coEvery { messages.previewResultMessages(any()) } returns preview(recipient("a"))
        coEvery { messages.sendResultMessages(any()) } throws refusal(409)
        model.refresh(); advanceUntilIdle()
        model.check(true)
        model.send { throw AssertionError("refused") }; advanceUntilIdle()
        assertEquals(R.string.wa_results_changed, model.state.value.message)
    }

    @Test fun `while the server cannot be reached after a lost answer nothing can be sent, and the list comes back by itself`() = runTest(dispatcher) {
        var there = true
        var arrived = false
        coEvery { messages.previewResultMessages(any()) } answers { if (!there) throw IOException() else if (arrived) preview(recipient("a", ResultRecipientBlocker.ALREADY_SENT), recipient("b")) else preview(recipient("a"), recipient("b")) }
        coEvery { messages.sendResultMessages(any()) } answers { there = false; throw IOException() }
        val model = reports()
        model.refresh(); advanceUntilIdle()
        model.choose(); advanceUntilIdle()
        model.toggle("b")
        model.check(true)
        model.send { throw AssertionError("not known to be sent") }; dispatcher.scheduler.advanceTimeBy(10_000)
        assertEquals(R.string.wa_no_answer_wait, model.state.value.message)
        model.check(true)
        model.send { throw AssertionError("sent from an old list") }; dispatcher.scheduler.advanceTimeBy(10_000)
        coVerify(exactly = 1) { messages.sendResultMessages(any()) }

        there = true; arrived = true
        advanceUntilIdle()
        val s = model.state.value
        assertEquals(R.string.wa_all_have_it, s.message)
        assertNull(s.failure); assertNull(s.unsure)
        assertEquals(listOf("b") to listOf("a"), s.ready.map { it.student.id } to s.alreadySent.map { it.student.id })
    }

    @Test fun `opened from the results of a class, that class and term are chosen`() = runTest(dispatcher) {
        coEvery { messages.previewResultMessages(any()) } returns preview(recipient("a"))
        val model = reports("sectionId" to "5A", "term" to "2")
        model.refresh(); advanceUntilIdle()
        assertEquals(listOf("a"), model.state.value.ready.map { it.student.id })
        coVerify(exactly = 1) { messages.previewResultMessages(match { it.sectionId == "5A" && it.termNo == 2 && it.sessionId == "y" }) }
    }

    @Test fun `a slow answer for the class before never shows under the new one`() = runTest(dispatcher) {
        val other = room.copy(id = "5B", name = "B")
        coEvery { messages.previewResultMessages(match { it.sectionId == "5A" }) } coAnswers { kotlinx.coroutines.delay(5_000); preview(recipient("old")) }
        coEvery { messages.previewResultMessages(match { it.sectionId == "5B" }) } returns preview(recipient("new"))
        val model = reports()
        model.refresh(); advanceUntilIdle()
        model.choose(); dispatcher.scheduler.advanceTimeBy(1_000)
        model.section(other); advanceUntilIdle()
        assertEquals(listOf("new"), model.state.value.ready.map { it.student.id })
    }

    @Test fun `the reason of a failed report comes from its message`() = runTest(dispatcher) {
        coEvery { messages.previewResultMessages(any()) } returns preview(recipient("a", ResultRecipientBlocker.SEND_FAILED), recipient("b", ResultRecipientBlocker.SEND_FAILED, number = "********9999"))
        coEvery { messages.listMessages(any(), any(), any(), any(), MessageStatus.FAILED, MessageKind.RESULT) } returns MessagePage(listOf(message(MessageStatus.FAILED, "INVALID_NUMBER", "ma"), message(MessageStatus.FAILED, "INVALID_NUMBER", "mb")), one)
        val model = reports()
        model.refresh(); advanceUntilIdle()
        model.choose(); advanceUntilIdle()
        assertEquals(listOf(Trouble.NOT_ON_WHATSAPP, Trouble.NUMBER_CHANGED), model.state.value.troubles.map { it.second })
    }

    private fun notice(language: Language, translation: NoticeTranslation?, status: NoticeStatus = NoticeStatus.DRAFT) =
        Notice("n", "Holiday", "body", language, status, translation, null, null, false, "u", null, null, null, null, null, null, "2026-12-21T05:00:00Z", "2026-12-21T05:00:00Z")

    @Test fun `one language or both`() {
        val both = NoticeForm(" Holiday ", "Closed", "بند")
        assertEquals(Triple("Holiday", Language.EN, "بند"), both.toWrite().let { Triple(it.title, it.language, it.translation?.value?.body) })
        val urdu = NoticeForm("Holiday", " ", "بند")
        assertEquals(Triple(Language.UR, "بند", Clearable<NoticeTranslation>(null)), urdu.toPatch().let { Triple(it.language, it.body, it.translation) })
        assertNull(urdu.toWrite().translation)
        assertFalse(NoticeForm("Holiday").complete)
        assertEquals(NoticeForm("Holiday", "", "body"), formOf(notice(Language.UR, null)))
        val n = notice(Language.EN, NoticeTranslation(body = "بند"))
        assertEquals("Holiday" to "بند", n.textIn(Language.UR))
        assertEquals("Holiday" to "body", n.textIn(Language.EN))
    }

    @Test fun `a new notice that is saved twice stays one notice`() = runTest(dispatcher) {
        val api = mockk<NoticesApi> {
            coEvery { createNotice(any()) } returns notice(Language.EN, null)
            coEvery { getNotice("n") } returns notice(Language.EN, null)
            coEvery { updateNotice("n", any()) } returns notice(Language.EN, null)
        }
        val model = WriteNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to NEW_NOTICE)), api, session(Role.ADMIN))
        model.refresh(); advanceUntilIdle()
        val ids = mutableListOf<String>()
        model.save(NoticeForm("Holiday", "body")) { ids += it }; advanceUntilIdle()
        model.save(NoticeForm("Holiday", "body")) { ids += it }; advanceUntilIdle() // nothing changed
        model.save(NoticeForm("Holiday", "more")) { ids += it }; advanceUntilIdle()
        assertEquals(listOf("n", "n", "n"), ids)
        coVerify(exactly = 1) { api.createNotice(any()) }
        coVerify(exactly = 1) { api.updateNotice("n", match { it.asPdf == false }) }
    }

    @Test fun `a new notice whose answer was lost is found again, not made twice`() = runTest(dispatcher) {
        val api = mockk<NoticesApi> {
            coEvery { createNotice(any()) } throws IOException()
            coEvery { listNotices(any(), any(), NoticeStatus.DRAFT) } returns NoticePage(listOf(notice(Language.EN, null).copy(id = "other", createdBy = "someone"), notice(Language.EN, null)), one)
            coEvery { getNotice("n") } returns notice(Language.EN, null)
            coEvery { updateNotice("n", any()) } returns notice(Language.EN, null)
        }
        for ((second, updates) in listOf("body " to 0, "body, corrected" to 1)) {
            val model = WriteNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to NEW_NOTICE)), api, session(Role.ADMIN))
            model.refresh(); advanceUntilIdle()
            var id: String? = null
            model.save(NoticeForm("Holiday", "body")) { id = it }; advanceUntilIdle()
            assertNull(id)
            model.save(NoticeForm("Holiday", second)) { id = it }; advanceUntilIdle()
            assertEquals("n", id)
            coVerify(exactly = updates) { api.updateNotice("n", any()) }
        }
        coVerify(exactly = 2) { api.createNotice(any()) } // once for each model
    }

    @Test fun `what changed since it was shown is not sent`() = runTest(dispatcher) {
        coEvery { messages.previewResultMessages(any()) } returns preview(recipient("a"))
        val reports = reports()
        reports.refresh(); advanceUntilIdle()
        reports.choose(); advanceUntilIdle()
        reports.check(true)
        coEvery { messages.previewResultMessages(any()) } returns preview(recipient("a").copy(percentage = "31.00"))
        reports.send { throw AssertionError("sent") }; advanceUntilIdle()
        assertEquals(R.string.wa_results_changed, reports.state.value.message)
        assertFalse(reports.state.value.checking)

        val api = mockk<NoticesApi> {
            coEvery { getNotice("n") } returns notice(Language.EN, null)
            coEvery { previewNoticeAudience("n", any()) } returns NoticePreview("n", NoticePreviewTemplateName.SCHOOL_NOTICE, NoticePreviewCounts(2, 2, 0, 0, 0, 0, 2, 0), emptyList())
        }
        val model = SendNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to "n")), api, messages, sessions, classes, sections, mockk(), session(Role.ADMIN))
        model.refresh(); advanceUntilIdle()
        model.kind(AudienceType.ALL); advanceUntilIdle()
        coEvery { api.getNotice("n") } returns notice(Language.EN, null).copy(body = "Other text")
        model.send { throw AssertionError("sent") }; advanceUntilIdle()
        assertEquals(R.string.wa_notice_changed, model.state.value.message)
        assertEquals("Other text", model.state.value.notice?.body) // now it can be read
    }

    private fun session(role: Role) = mockk<SessionStore> {
        every { state } returns MutableStateFlow(SessionState.SignedIn(Me("u", "Sara", null, role, "s", "Al-Noor", Language.EN, listOf("notices.send_scoped"), emptyList())))
    }

    @Test fun `a notice goes to as many parents as were shown, and a teacher sees the outcome without the status screen`() = runTest(dispatcher) {
        val api = mockk<NoticesApi> {
            coEvery { getNotice("n") } returns notice(Language.EN, null)
            coEvery { previewNoticeAudience("n", any()) } returns NoticePreview("n", NoticePreviewTemplateName.SCHOOL_NOTICE, NoticePreviewCounts(30, 28, 0, 0, 1, 1, 20, 8), emptyList())
            coEvery { sendNotice("n", any()) } returns SendAccepted("batch", 28, 1, 0)
        }
        fun model(role: Role) = SendNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to "n")), api, messages, sessions, classes, sections, mockk(), session(role))
        val teacher = model(Role.TEACHER)
        teacher.refresh(); advanceUntilIdle()
        teacher.send { }; advanceUntilIdle()
        coVerify(exactly = 0) { api.sendNotice(any(), any()) } // nobody chosen yet
        teacher.kind(AudienceType.SECTION); advanceUntilIdle() // the only class is chosen by itself
        teacher.send { throw AssertionError("a teacher cannot open the batch") }; advanceUntilIdle()
        assertEquals(28, teacher.state.value.done?.queued)
        coVerify(exactly = 1) { api.sendNotice("n", NoticeSendRequest(Audience(AudienceType.SECTION, Clearable("5A")), 28)) }

        val admin = model(Role.ADMIN)
        admin.refresh(); advanceUntilIdle()
        admin.kind(AudienceType.ALL); advanceUntilIdle()
        var batch: String? = null
        admin.send { batch = it }; advanceUntilIdle()
        assertEquals("batch", batch)
        coEvery { api.sendNotice("n", any()) } throws refusal(409)
        admin.send { throw AssertionError("refused") }; advanceUntilIdle()
        assertEquals(R.string.wa_notice_changed, admin.state.value.message)
    }

    @Test fun `a notice whose answer was lost is not offered again until the list was read`() = runTest(dispatcher) {
        var there = true
        var arrived = false
        val api = mockk<NoticesApi> {
            coEvery { getNotice("n") } answers { if (there) notice(Language.EN, null) else throw IOException() }
            coEvery { previewNoticeAudience("n", any()) } answers {
                if (!there) throw IOException()
                NoticePreview("n", NoticePreviewTemplateName.SCHOOL_NOTICE, if (arrived) NoticePreviewCounts(3, 0, 3, 0, 0, 0, 0, 0) else NoticePreviewCounts(3, 3, 0, 0, 0, 0, 3, 0), emptyList())
            }
            coEvery { sendNotice("n", any()) } answers { there = false; throw IOException() }
        }
        val model = SendNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to "n")), api, messages, sessions, classes, sections, mockk(), session(Role.ADMIN))
        model.refresh(); advanceUntilIdle()
        model.kind(AudienceType.ALL); advanceUntilIdle()
        repeat(2) { model.send { throw AssertionError("not known to be sent") }; dispatcher.scheduler.advanceTimeBy(10_000) }
        coVerify(exactly = 1) { api.sendNotice(any(), any()) }
        assertEquals(R.string.wa_no_answer_wait, model.state.value.message)
        there = true; arrived = true
        advanceUntilIdle()
        assertEquals(R.string.wa_all_have_notice, model.state.value.message)
        assertFalse(model.state.value.unsure)
    }
}
