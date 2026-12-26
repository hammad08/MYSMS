package com.school.sms.feature.whatsapp

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.database.NoticeText
import com.school.sms.core.database.SendsStore
import com.school.sms.core.database.StudentRecord
import com.school.sms.core.database.StudentsStore
import com.school.sms.core.database.text
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.Audience
import com.school.sms.core.network.api.AudienceType
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.Enrollment
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Message
import com.school.sms.core.network.api.MessageKind
import com.school.sms.core.network.api.MessagePage
import com.school.sms.core.network.api.MessageStatus
import com.school.sms.core.network.api.MessagingApi
import com.school.sms.core.network.api.Notice
import com.school.sms.core.network.api.NoticePreview
import com.school.sms.core.network.api.NoticePreviewCounts
import com.school.sms.core.network.api.NoticePreviewTemplateName
import com.school.sms.core.network.api.NoticeRecipient
import com.school.sms.core.network.api.NoticeRecipientDisposition
import com.school.sms.core.network.api.NoticeSendRequest
import com.school.sms.core.network.api.NoticeStatus
import com.school.sms.core.network.api.NoticeTranslation
import com.school.sms.core.network.api.NoticeWrite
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
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentSummary
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import java.io.File
import java.io.IOException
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

    /** This phone. By default there is not enough on it to work without internet. */
    private val phone = mockk<PhonePreviews> { coEvery { reports(any(), any()) } returns null; coEvery { notice(any(), any()) } throws IOException() }
    private val sends = mockk<SendsStore>(relaxUnitFun = true) {
        coEvery { isWritten(any()) } returns false
        coEvery { notice(any<String>(), any<suspend () -> Notice>()) } coAnswers { secondArg<suspend () -> Notice>()() }
    }

    private fun child(id: String) = StudentSummary(id, "2026-$id", id, null, "Class 5", "A", "5A", 1, true, "********4567")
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

    private fun reports(vararg chosen: Pair<String, String>) = SendReportsViewModel(SavedStateHandle(mapOf(*chosen)), messages, sessions, classes, sections, phone, sends)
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
        assertEquals(Triple("Holiday", Language.EN, "بند"), both.text().toWrite("n").let { Triple(it.title, it.language, it.translation?.value?.body) })
        val urdu = NoticeForm("Holiday", " ", "بند")
        assertEquals(Triple(Language.UR, "بند", Clearable<NoticeTranslation>(null)), urdu.text().toPatch().let { Triple(it.language, it.body, it.translation) })
        assertNull(urdu.text().toWrite("n").translation)
        assertFalse(NoticeForm("Holiday").complete)
        assertEquals(NoticeForm("Holiday", "", "body"), formOf(notice(Language.UR, null)))
        val n = notice(Language.EN, NoticeTranslation(body = "بند"))
        assertEquals("Holiday" to "بند", n.textIn(Language.UR))
        assertEquals("Holiday" to "body", n.textIn(Language.EN))
    }

    @Test fun `a new notice that is saved twice stays one notice`() = runTest(dispatcher) {
        val api = mockk<NoticesApi> {
            coEvery { createNotice(any()) } returns notice(Language.EN, null)
            coEvery { getNotice(any()) } returns notice(Language.EN, null)
            coEvery { updateNotice(any(), any()) } returns notice(Language.EN, null)
        }
        val model = WriteNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to NEW_NOTICE)), api, sends)
        model.refresh(); advanceUntilIdle()
        val ids = mutableListOf<String>()
        model.save(NoticeForm("Holiday", "body")) { ids += it }; advanceUntilIdle()
        model.save(NoticeForm("Holiday", "body")) { ids += it }; advanceUntilIdle() // nothing changed
        model.save(NoticeForm("Holiday", "more")) { ids += it }; advanceUntilIdle()
        assertEquals(ids[0], ids[2])
        coVerify(exactly = 1) { api.createNotice(any()) }
        coVerify(exactly = 1) { api.updateNotice(ids[0], match { it.asPdf == false }) }
    }

    @Test fun `without an answer a notice waits on the phone, with the id it was sent with`() = runTest(dispatcher) {
        var id: String? = null
        val api = mockk<NoticesApi> { coEvery { createNotice(any()) } answers { id = firstArg<NoticeWrite>().id; throw IOException() } }
        val model = WriteNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to NEW_NOTICE)), api, sends)
        model.refresh(); advanceUntilIdle()
        var opened: String? = null
        coEvery { sends.notice(any<String>(), any<suspend () -> Notice>()) } returns notice(Language.EN, null)
        model.save(NoticeForm(" Holiday", "body")) { opened = it }; advanceUntilIdle()
        assertEquals(id, opened)
        coVerify(exactly = 1) { sends.write(id!!, NoticeText("Holiday", "body", Language.EN), null) }
        // What waits already is changed on the phone, whether there is internet or not.
        coEvery { sends.isWritten(id!!) } returns true
        model.save(NoticeForm("Holiday", "more")) { opened = it }; advanceUntilIdle()
        coVerify(exactly = 1) { sends.write(id!!, NoticeText("Holiday", "more", Language.EN), any()) }
        coVerify(exactly = 1) { api.createNotice(any()) }
    }

    @Test fun `without internet reports and notices are shown from the phone and wait`() = runTest(dispatcher) {
        coEvery { messages.previewResultMessages(any()) } throws IOException()
        coEvery { phone.reports("5A", 1) } returns preview(recipient("a"), recipient("b"), recipient("c", ResultRecipientBlocker.NO_CONSENT))
        val reports = reports()
        reports.refresh(); advanceUntilIdle()
        reports.choose(); advanceUntilIdle()
        assertTrue(reports.state.value.onPhone)
        reports.toggle("b")
        reports.check(true)
        var opened: String? = "nothing"
        reports.send { opened = it }; advanceUntilIdle()
        assertNull(opened)
        coVerify(exactly = 1) { sends.reports("y", "5A", 1, any(), mapOf("a" to "PASS 84.00", "c" to "PASS 84.00")) }

        val api = mockk<NoticesApi> { coEvery { getNotice("n") } returns notice(Language.EN, null); coEvery { previewNoticeAudience("n", any()) } throws IOException() }
        fun got(id: String, d: NoticeRecipientDisposition) = NoticeRecipient(child(id), "****4567", d, null, null, null)
        coEvery { phone.notice(any(), any()) } returns NoticePreview("n", NoticePreviewTemplateName.SCHOOL_NOTICE, NoticePreviewCounts(3, 1, 0, 0, 1, 1, 1, 0), listOf(
            got("a", NoticeRecipientDisposition.WILL_SEND), got("b", NoticeRecipientDisposition.SAME_FAMILY), got("c", NoticeRecipientDisposition.SKIPPED_NO_CONSENT),
        ))
        val model = SendNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to "n")), api, messages, sessions, classes, sections, mockk(), phone, sends)
        model.refresh(); advanceUntilIdle()
        model.kind(AudienceType.ALL); advanceUntilIdle()
        assertTrue(model.state.value.onPhone)
        opened = "nothing"
        model.send { opened = it }; advanceUntilIdle()
        assertNull(opened)
        coVerify(exactly = 1) { sends.notice("n", NoticeText("Holiday", "body", Language.EN), Audience(AudienceType.ALL), "Holiday", setOf("a", "b")) }
        coVerify(exactly = 0) { api.sendNotice(any(), any()); messages.sendResultMessages(any()) }
    }

    @Test fun `the phone names a parent once for a family and says why others get nothing`() = runTest(dispatcher) {
        fun student(id: String, number: String?, agreed: Boolean = true, stopped: Boolean = false, language: Language? = null) = mockk<Student> {
            every { this@mockk.id } returns id; every { name } returns id; every { fatherName } returns "Imran"; every { admissionNo } returns id
            every { whatsappNumber } returns number; every { whatsappNumberMasked } returns (number?.let { "****${it.takeLast(4)}" } ?: "")
            every { whatsappOptIn } returns agreed; every { optedOutByStop } returns stopped; every { preferredLanguage } returns language
            every { enrollment } returns Enrollment("e$id", "y", "5", "Class 5", "5A", "A", 1)
        }
        val all = listOf(student("a", "923001"), student("b", "923001", agreed = false), student("c", "923002", agreed = false), student("d", null), student("e", "923003", stopped = true), student("f", "923004", language = Language.EN))
        val students = mockk<StudentsStore> { coEvery { everyone() } returns all.map { StudentRecord(it) } }
        val settings = mockk<SettingsApi> { coEvery { getSchoolSettings() } returns mockk { every { defaultLanguage } returns Language.UR } }
        val p = PhonePreviews(mockk(), mockk(), students, settings).notice(notice(Language.EN, NoticeTranslation(body = "بند")), Audience(AudienceType.CLASS, Clearable("5")))
        assertEquals(NoticePreviewCounts(6, 2, 0, 0, 1, 3, 1, 1), p.counts)
        assertEquals(
            listOf("will_send", "same_family", "skipped_no_consent", "skipped_invalid_number", "skipped_opted_out", "will_send"), p.recipients.map { it.disposition.value },
        )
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
        val model = SendNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to "n")), api, messages, sessions, classes, sections, mockk(), phone, sends)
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

    @Test fun `a notice goes to as many parents as were shown, and a teacher opens who got it as an admin does`() = runTest(dispatcher) {
        val api = mockk<NoticesApi> {
            coEvery { getNotice("n") } returns notice(Language.EN, null)
            coEvery { previewNoticeAudience("n", any()) } returns NoticePreview("n", NoticePreviewTemplateName.SCHOOL_NOTICE, NoticePreviewCounts(30, 28, 0, 0, 1, 1, 20, 8), emptyList())
            coEvery { sendNotice("n", any()) } returns SendAccepted("batch", 28, 1, 0)
        }
        fun model() = SendNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to "n")), api, messages, sessions, classes, sections, mockk(), phone, sends)
        val teacher = model()
        teacher.refresh(); advanceUntilIdle()
        teacher.send { }; advanceUntilIdle()
        coVerify(exactly = 0) { api.sendNotice(any(), any()) } // nobody chosen yet
        teacher.kind(AudienceType.SECTION); advanceUntilIdle() // the only class is chosen by itself
        var opened: String? = null
        teacher.send { opened = it }; advanceUntilIdle()
        assertEquals("batch", opened)
        coVerify(exactly = 1) { api.sendNotice("n", NoticeSendRequest(Audience(AudienceType.SECTION, Clearable("5A")), 28)) }

        val admin = model()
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
            coEvery { listNotices(any(), any(), any()) } throws IOException()
            coEvery { previewNoticeAudience("n", any()) } answers {
                if (!there) throw IOException()
                NoticePreview("n", NoticePreviewTemplateName.SCHOOL_NOTICE, if (arrived) NoticePreviewCounts(3, 0, 3, 0, 0, 0, 0, 0) else NoticePreviewCounts(3, 3, 0, 0, 0, 0, 3, 0), emptyList())
            }
            coEvery { sendNotice("n", any()) } answers { there = false; throw IOException() }
        }
        val model = SendNoticeViewModel(SavedStateHandle(mapOf(NOTICE_ID to "n")), api, messages, sessions, classes, sections, mockk(), phone, sends)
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
