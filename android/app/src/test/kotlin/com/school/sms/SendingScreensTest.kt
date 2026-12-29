@file:OptIn(ExperimentalRoborazziApi::class)

package com.school.sms

import android.app.Application
import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.LayoutDirection
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import com.school.sms.core.network.api.AudienceType
import com.school.sms.core.network.api.BatchDetail
import com.school.sms.core.network.api.BatchDetailCounts
import com.school.sms.core.network.api.BatchStatus
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Message
import com.school.sms.core.network.api.MessageBatchSummary
import com.school.sms.core.network.api.MessageBatchSummaryCounts
import com.school.sms.core.network.api.MessageKind
import com.school.sms.core.network.api.MessageStatus
import com.school.sms.core.network.api.Notice
import com.school.sms.core.network.api.NoticePreview
import com.school.sms.core.network.api.NoticePreviewCounts
import com.school.sms.core.network.api.NoticePreviewTemplateName
import com.school.sms.core.network.api.NoticeRecipient
import com.school.sms.core.network.api.NoticeRecipientDisposition
import com.school.sms.core.network.api.NoticeStatus
import com.school.sms.core.network.api.NoticeTranslation
import com.school.sms.core.network.api.ResultRecipient
import com.school.sms.core.network.api.ResultRecipientBlocker
import com.school.sms.core.network.api.ResultRecipientOutcome
import com.school.sms.core.network.api.ResultRecipientPreviousSend
import com.school.sms.core.network.api.ResultRecipientResultStatus
import com.school.sms.core.network.api.ResultSendPreview
import com.school.sms.core.network.api.ResultSendPreviewCounts
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.theme.SchoolTheme
import com.school.sms.feature.whatsapp.Draft
import com.school.sms.feature.whatsapp.Fix
import com.school.sms.feature.whatsapp.NoticeList
import com.school.sms.feature.whatsapp.NoticesActions
import com.school.sms.feature.whatsapp.NoticesScreen
import com.school.sms.feature.whatsapp.SendNoticeActions
import com.school.sms.feature.whatsapp.SendNoticeScreen
import com.school.sms.feature.whatsapp.SendNoticeState
import com.school.sms.feature.whatsapp.SendReportsActions
import com.school.sms.feature.whatsapp.SendReportsScreen
import com.school.sms.feature.whatsapp.SendReportsState
import com.school.sms.feature.whatsapp.SendStatus
import com.school.sms.feature.whatsapp.StatusActions
import com.school.sms.feature.whatsapp.StatusScreen
import com.school.sms.feature.whatsapp.WriteNoticeScreen
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.junit.Assert.assertTrue
import androidx.compose.ui.test.performScrollTo
import com.school.sms.core.ui.nav.Route
import com.school.sms.feature.whatsapp.MessagesScreen
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Draws the sending screens in both languages. Pictures go to build/screens when SCREENS=1 is set. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class, qualifiers = "w390dp-h844dp-xhdpi")
class SendingScreensTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun show(language: String, content: @Composable () -> Unit) {
        AppLanguage.choose(compose.activity, language)
        val context: Context = compose.activity.createConfigurationContext(AppLanguage.configuration(compose.activity))
        compose.setContent {
            CompositionLocalProvider(
                LocalContext provides context, LocalConfiguration provides context.resources.configuration,
                LocalLayoutDirection provides if (language == AppLanguage.URDU) LayoutDirection.Rtl else LayoutDirection.Ltr,
            ) { SchoolTheme(content) }
        }
    }

    private val options = RoborazziOptions(taskType = RoborazziTaskType.Record)
    private fun picture(name: String) { if (System.getenv("SCREENS") != null) compose.onRoot().captureRoboImage("build/screens/$name.png", options) }
    /** With the panel that lies over the screen. */
    private fun screen(name: String) { if (System.getenv("SCREENS") != null) captureScreenRoboImage("build/screens/$name.png", options) }

    private val school = "Al-Noor Public School"
    private val room = Section("5A", "5", "Class 5", "A", 9)
    private val session = Session("y", "2026-27", "2026-04-01", "2027-03-31", true)

    private fun child(name: String, roll: Int) = StudentSummary(name, "2026-$roll", name, null, "Class 5", "A", "5A", roll, true, "********4567")
    private fun recipient(name: String, roll: Int, percentage: String, vararg blockers: ResultRecipientBlocker, number: String = "********4567", last: MessageStatus? = null, urdu: Boolean = true) = ResultRecipient(
        child(name, roll), if (ResultRecipientBlocker.INCOMPLETE_MARKS in blockers) ResultRecipientResultStatus.INCOMPLETE else ResultRecipientResultStatus.COMPLETE,
        if (percentage < "40") ResultRecipientOutcome.FAIL else ResultRecipientOutcome.PASS, percentage, number, true, true, if (urdu) Language.UR else Language.EN,
        blockers.isEmpty(), blockers.toList(), last, ResultRecipientPreviousSend.NONE, if (last != null) "m$roll" else null,
    )

    private val people = listOf(
        recipient("Ali Raza", 1, "84.00"), recipient("Ayesha Noor", 2, "91.50", urdu = false), recipient("Bilal Ahmed", 3, "36.25"), recipient("Fatima Tariq", 4, "72.00"),
        recipient("Hamza Khan", 5, "66.00", ResultRecipientBlocker.NO_CONSENT), recipient("Hira Aslam", 6, "58.00", ResultRecipientBlocker.INVALID_NUMBER, number = "****"),
        recipient("Maryam Iqbal", 7, "77.00", ResultRecipientBlocker.SEND_FAILED, last = MessageStatus.FAILED), recipient("Omar Farooq", 8, "69.00", ResultRecipientBlocker.ALREADY_SENT, last = MessageStatus.READ),
    )
    private fun reports(list: List<ResultRecipient> = people, term: Int = 1) = SendReportsState(
        listOf(session), session, listOf(room), room, term, ResultSendPreview("5A", term, false, true, list, ResultSendPreviewCounts(list.size, 0, 0, 0, 0, 0)),
        failed = mapOf("m7" to message("m7", "Maryam Iqbal", MessageStatus.FAILED, "INVALID_NUMBER")), loading = false,
    )
    private fun message(id: String, name: String, status: MessageStatus, code: String? = null) =
        Message(id, "b", name, name, null, MessageKind.RESULT, status, "result_report", Language.UR, "********4567", 1, code, null, null, null, null, AT, AT)

    private val done = mutableListOf<String>()
    private val reportActions = SendReportsActions({}, {}, {}, { done += "toggle $it" }, {}, { done += "check $it" }, { done += "send" }, { fix, id, m -> done += "$fix $id $m" }, {})

    @Test fun chooseReports() {
        show("en") { SendReportsScreen(reports(), school, true, reportActions) {} }
        compose.onNodeWithText("3 cannot be sent yet").assertIsDisplayed()
        compose.onNodeWithText("Not on WhatsApp").assertIsDisplayed()
        compose.onNodeWithContentDescription("Change number, Maryam Iqbal").performClick()
        assertEquals(listOf("CHANGE_NUMBER Maryam Iqbal m7"), done)
        compose.onNodeWithText("4 of 4 selected").assertIsDisplayed()
        picture("reports-choose")
        compose.onNodeWithText("Next: check 4 messages").performClick()
        assertEquals("check true", done.last())
    }

    @Test fun chooseReportsUrdu() {
        show("ur") { SendReportsScreen(reports(), school, true, reportActions) {} }
        picture("reports-choose-ur")
    }

    @Test fun chooseReportsNothingChosen() {
        show("en") { SendReportsScreen(SendReportsState(listOf(session), session, listOf(room), loading = false), school, true, reportActions) {} }
        compose.onNodeWithText("Choose a class and a term to see who gets a result card.").assertIsDisplayed()
        picture("reports-start")
        compose.onNodeWithContentDescription("Class: Choose").performClick()
        compose.onNodeWithText("Choose a class").assertIsDisplayed()
        screen("reports-pick-class")
    }

    @Test fun marksMissing() {
        show("en") { SendReportsScreen(reports(listOf(recipient("Ali Raza", 1, "84.00", ResultRecipientBlocker.SECTION_INCOMPLETE), recipient("Ayesha Noor", 2, "0", ResultRecipientBlocker.INCOMPLETE_MARKS))), school, true, reportActions) {} }
        compose.onNodeWithText("Marks are missing").assertIsDisplayed()
        compose.onNodeWithText("Next: check", substring = true).assertDoesNotExist()
        picture("reports-marks-missing")
    }

    @Test fun checkReports() {
        compose.mainClock.autoAdvance = false
        show("en") { SendReportsScreen(reports().copy(checking = true, off = setOf("Bilal Ahmed")), school, true, reportActions) {} }
        compose.mainClock.advanceTimeBy(300)
        compose.onNodeWithText("Send 3 result cards").assertIsNotEnabled() // a second tap on "Next" does not send
        compose.mainClock.advanceTimeBy(1000)
        compose.onNodeWithText("Send 3 result cards").assertIsEnabled()
        picture("reports-check")
        compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("5 get no message"))
        for (reason in listOf("1: Parent has not agreed", "1: No WhatsApp number", "1: Not on WhatsApp", "1: already have this result card", "1: not ticked")) compose.onNodeWithText(reason, substring = true).assertExists(reason)
        compose.mainClock.advanceTimeBy(1000)
        picture("reports-check-below")
    }

    @Test fun backWaitsWhileSending() {
        show("en") { SendReportsScreen(reports().copy(checking = true, busy = true), school, true, reportActions) {} }
        compose.onNodeWithContentDescription("Back").performClick()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertEquals(emptyList<String>(), done)
    }

    @Test fun checkReportsUrdu() {
        show("ur") { SendReportsScreen(reports().copy(checking = true), school, true, reportActions) {} }
        picture("reports-check-ur")
    }

    private fun batch(status: BatchStatus, kind: MessageKind = MessageKind.RESULT) = SendStatus(
        BatchDetail(
            "b", kind, if (kind == MessageKind.RESULT) "Class 5 A, Term 1" else "Winter holidays, All parents",
            JsonObject(if (kind == MessageKind.RESULT) mapOf("term_no" to JsonPrimitive(1)) else mapOf("notice_id" to JsonPrimitive("n"), "audience_type" to JsonPrimitive("all"))), "Admin", AT, status, 8, 1, 0,
            BatchDetailCounts(1, 1, 1, 1, 3, 1, 0), null,
            listOf(
                message("1", "Ali Raza", MessageStatus.PENDING), message("2", "Ayesha Noor", MessageStatus.SENT), message("3", "Bilal Ahmed", MessageStatus.DELIVERED), message("4", "Fatima Tariq", MessageStatus.READ),
                message("5", "Hamza Khan", MessageStatus.FAILED, "INVALID_NUMBER"), message("6", "Hira Aslam", MessageStatus.FAILED, "NETWORK_ERROR"), message("7", "Maryam Iqbal", MessageStatus.FAILED, "DELIVERY_UNKNOWN"),
                message("8", "Omar Farooq", MessageStatus.SKIPPED, "NO_CONSENT"),
            ),
        ),
    )
    private val statusActions = StatusActions({ fix, m -> done += "$fix ${m.id}" }, {}, {}, {}, {})

    @Test fun status() {
        show("en") { StatusScreen(PageState(batch(BatchStatus.SENDING), loading = false), true, statusActions) {} }
        compose.onNodeWithText("3 of 7 sent").assertIsDisplayed()
        picture("status")
        compose.onNodeWithContentDescription("Try again, Maryam Iqbal").performClick()
        assertEquals(emptyList<String>(), done) // it may have arrived, so it asks first
        screen("status-ask-again")
        compose.onNodeWithText("Send again").performClick()
        assertEquals(listOf("RETRY_ANYWAY 7"), done)
        compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Fatima Tariq"))
        picture("status-below")
    }

    @Test fun statusUrdu() {
        show("ur") { StatusScreen(PageState(batch(BatchStatus.entries.first { it != BatchStatus.SENDING }, MessageKind.NOTICE), loading = false), true, statusActions) {} }
        picture("status-ur")
    }

    private fun notice(title: String = "Winter holidays", by: String = "Admin", status: NoticeStatus = NoticeStatus.DRAFT) = Notice(
        title, title, "The school is closed from 25 December to 5 January. Classes start again on 6 January at 8:00.", Language.EN, status,
        NoticeTranslation(body = "اسکول 25 دسمبر سے 5 جنوری تک بند رہے گا۔ کلاسیں 6 جنوری کو صبح 8 بجے شروع ہوں گی۔"), null, null, false, by, by, null, null, null, null, null, AT, AT,
    )
    private fun sent(id: String, failed: Int) = MessageBatchSummary(
        id, MessageKind.NOTICE, "Fees are due, Class 5", JsonObject(mapOf("notice_id" to JsonPrimitive(id), "audience_type" to JsonPrimitive("class"))), "Admin", AT, BatchStatus.entries.first { it != BatchStatus.SENDING }, 9, 0, 0,
        MessageBatchSummaryCounts(0, 2, 4, 9 - 6 - failed, failed, 0, 0), null,
    )
    private val list = NoticeList(listOf(notice()), listOf(notice("Sports day", "Nadia Hussain")), listOf(sent("1", 2), sent("2", 0)))
    private val noticesActions = NoticesActions({}, { done += "send $it" }, {}, {}, {})

    @Test fun notices() {
        show("en") { NoticesScreen(PageState(list, loading = false), true, noticesActions) {} }
        compose.onNodeWithText("Winter holidays", substring = true).performClick()
        assertEquals(listOf("send Winter holidays"), done)
        picture("notices")
    }
    private fun batch(id: String, kind: MessageKind, label: String, sent: Int, failed: Int, ref: Map<String, JsonPrimitive> = emptyMap()) =
        MessageBatchSummary(id, kind, label, JsonObject(ref), "Admin", AT, BatchStatus.COMPLETED, sent + failed, 0, 0, MessageBatchSummaryCounts(0, sent, 0, 0, failed, 0, 0), null)
    private val messages = list.copy(batches = listOf(
        batch("r", MessageKind.RESULT, "Class 5 A, Term 1", 24, 3, mapOf("term_no" to JsonPrimitive(1))), batch("n", MessageKind.NOTICE, "Winter holidays, All parents", 281, 0, mapOf("audience_type" to JsonPrimitive("all"))),
        batch("d", MessageKind.DIARY, "Class 4 B, 18 December 2026", 1, 0),
    ))

    /** The Messages tab: result cards, notices and homework in one place. */
    @Test fun messagesForAnAdmin() {
        val opened = mutableListOf<Route>()
        show("en") { MessagesScreen(PageState(messages, loading = false), noticesActions, opened::add) {} }
        picture("messages-en")
        for (text in listOf("Result cards", "Homework diary")) compose.onNodeWithText(text).performClick()
        assertEquals(listOf(Route.SendReportsWizard, Route.DiaryPicker), opened)
        for (text in listOf("Term 1 result cards, \u2066Class 5 A\u2069", "Sent to 24 parents, 3 did not arrive", "Fix", "Sent to 281 parents", "Homework diary, \u2066Class 4 B\u2069")) compose.onNodeWithText(text, substring = true).performScrollTo().assertIsDisplayed()
    }
    @Test fun messagesSendingOff() {
        val opened = mutableListOf<Any>()
        done.clear()
        show("en") { MessagesScreen(PageState(messages, loading = false), noticesActions, opened::add, sendingOn = false) {} }
        for (text in listOf("Result cards", "Notice", "Homework diary")) compose.onNodeWithText(text).performClick()
        assertEquals(emptyList<Any>(), opened + done)
        picture("sending-off-messages-en")
    }

    @Test fun statusSendingOff() {
        val off = StatusActions(statusActions.fix, statusActions.retryAll, statusActions.sendToOthers, statusActions.home, statusActions.refresh, sendingOn = false)
        show("en") { StatusScreen(PageState(batch(BatchStatus.entries.first { it != BatchStatus.SENDING }, MessageKind.NOTICE), loading = false), true, off) {} }
        for (again in listOf("Try again", "Send this notice to others")) compose.onAllNodesWithText(again).assertCountEquals(0)
        picture("sending-off-status-en")
    }

    @Test fun messagesUrdu() { show("ur") { MessagesScreen(PageState(messages, loading = false), noticesActions, {}) {} }; picture("messages-ur") }

    @Test fun noticesUrdu() { show("ur") { NoticesScreen(PageState(list, loading = false), true, noticesActions) {} }; picture("notices-ur") }
    @Test fun noticesOfATeacher() {
        show("en") { NoticesScreen(PageState(NoticeList(listOf(notice())), loading = false), false, noticesActions) {} }
        compose.onNodeWithText("Send").assertDoesNotExist()
        picture("notices-teacher")
    }

    @Test fun writeNotice() {
        show("en") { WriteNoticeScreen(PageState(Draft(null), loading = false), { done += it.title }, {}, {}, {}) }
        compose.onNodeWithText("Next: choose who gets it").performClick()
        for (needed in listOf("Enter a title.", "Write the notice in English, Urdu or both.")) compose.onNodeWithText(needed).assertExists()
        picture("notice-write-wrong")
        assertEquals(emptyList<Any?>(), done)
        compose.onNode(hasText("Title") and hasSetTextAction()).performTextInput("Winter holidays")
        compose.onNodeWithText("Enter a title.").assertDoesNotExist()
        compose.onNodeWithContentDescription("Notice in English").performTextInput("The school is closed.")
        compose.onNodeWithText("Write the notice in English, Urdu or both.").assertDoesNotExist()
        compose.onNodeWithText("Next: choose who gets it").performClick()
        assertEquals(listOf("Winter holidays"), done)
        picture("notice-write")
    }
    /** On a small phone the buttons must not lie over the text that is being typed. */
    @Test @Config(sdk = [34], application = Application::class, qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    fun writeNoticeWithKeyboardOnSmallPhone() {
        show("en") { WriteNoticeScreen(PageState(Draft(null), loading = false), {}, {}, {}, {}) }
        val field = { compose.onNodeWithContentDescription("Notice in English").fetchSemanticsNode().boundsInRoot }
        compose.runOnUiThread {
            WindowCompat.setDecorFitsSystemWindows(compose.activity.window, false)
            val insets = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, 560)).setVisible(WindowInsetsCompat.Type.ime(), true).build()
            ViewCompat.dispatchApplyWindowInsets(compose.activity.window.decorView, insets)
        }
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Notice in English").performScrollTo()
        picture("notice-write-keyboard")
        assertTrue("${field()}", field().height > 100)
        compose.onNodeWithText("Next: choose who gets it").performScrollTo().assertIsDisplayed()
    }
    @Test fun writeNoticeUrdu() { show("ur") { WriteNoticeScreen(PageState(Draft(notice()), loading = false), {}, {}, {}, {}) }; picture("notice-write-ur") }

    private fun send() = SendNoticeState(
        notice(), listOf(SchoolClass("5", "y", "Class 5", 1) to listOf(room)), AudienceType.ALL, loading = false,
        preview = NoticePreview(
            "n", NoticePreviewTemplateName.entries.first { it != NoticePreviewTemplateName.SCHOOL_NOTICE_PDF }, NoticePreviewCounts(9, 5, 1, 0, 1, 2, 2, 3),
            listOf(
                NoticeRecipient(child("Hamza Khan", 5), "********4567", NoticeRecipientDisposition.SKIPPED_NO_CONSENT, null, null, null),
                NoticeRecipient(child("Hira Aslam", 6), "****", NoticeRecipientDisposition.SKIPPED_INVALID_NUMBER, null, null, null),
            ),
        ),
    )
    private val sendActions = SendNoticeActions({}, {}, {}, {}, { done += "send" }, {}, { fix, id, _ -> done += "$fix $id" }, {})

    @Test fun sendNotice() {
        show("en") { SendNoticeScreen(send(), school, true, sendActions) {} }
        picture("notice-send")
        compose.onNodeWithText("2 get no message").assertIsDisplayed() // without scrolling
        compose.onNodeWithText("Send to 5 parents").performClick()
        assertEquals(emptyList<String>(), done) // the second tap sends
        compose.onNodeWithText("Send to 5 parents?").assertIsDisplayed()
        compose.onAllNodesWithText("2 get no message").assertCountEquals(2)
        screen("notice-send-sure")
        compose.onNodeWithText("Yes, send to 5 parents").performClick()
        assertEquals(listOf("send"), done)
        compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("No WhatsApp number", substring = true))
        compose.onNodeWithText("Parent has not agreed", substring = true).assertExists()
        picture("notice-send-below")
    }
    @Test fun sendNoticeUrdu() {
        show("ur") { SendNoticeScreen(send(), school, true, sendActions) {} }
        picture("notice-send-ur")
    }
    @Test fun sendNoticeAsTeacher() {
        show("en") { SendNoticeScreen(send().copy(kind = AudienceType.SECTION, section = room), school, false, sendActions) {} }
        compose.onNodeWithText("All parents").assertDoesNotExist()
        compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("No WhatsApp number", substring = true))
        compose.onNodeWithText("Add number").assertDoesNotExist()
        compose.onNodeWithText("admin", substring = true).assertExists()
        picture("notice-send-teacher")
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi", fontScale = 1.5f) fun smallPhoneLargeLetters() {
        show("en") { SendReportsScreen(reports(), school, true, reportActions) {} }
        compose.onNodeWithText("Next: check 4 messages").assertIsDisplayed()
        picture("reports-choose-small")
    }
    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi", fontScale = 1.5f) fun smallPhoneLargeLettersUrdu() {
        show("ur") { SendNoticeScreen(send(), school, true, sendActions) {} }
        picture("notice-send-small-ur")
    }
    @Test @Config(qualifiers = "w844dp-h390dp-land-xhdpi") fun sideways() {
        show("en") { SendReportsScreen(reports().copy(checking = true), school, true, reportActions) {} }
        picture("reports-check-sideways")
    }

    private companion object { const val AT = "2026-12-21T05:00:00Z" }

    /** A teacher retries, but only an admin changes a number or a consent. */
    @Test fun aTeacherSendsReports() {
        val failed = reports().copy(failed = mapOf("m7" to message("m7", "Maryam Iqbal", MessageStatus.FAILED, "NETWORK_ERROR")))
        show("en") { SendReportsScreen(failed, school, false, reportActions) {} }
        compose.onNodeWithText("Ask an admin", substring = true).assertIsDisplayed()
        for (name in listOf("Hamza Khan", "Hira Aslam")) compose.onNode(hasContentDescription(", $name", substring = true)).assertDoesNotExist()
        compose.onNodeWithContentDescription("Try again, Maryam Iqbal").performClick()
        assertEquals(listOf("RETRY Maryam Iqbal m7"), done)
        picture("send-reports-teacher-en")
    }

    @Test fun aTeacherSeesTheStatus() {
        show("ur") { StatusScreen(PageState(batch(BatchStatus.entries.first { it != BatchStatus.SENDING }), loading = false), false, statusActions) {} }
        compose.onNodeWithText("ایڈمن سے کہیں", substring = true).assertIsDisplayed()
        picture("send-status-teacher-ur")
    }
}
