@file:OptIn(ExperimentalRoborazziApi::class)

package com.school.sms

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.LayoutDirection
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.captureScreenRoboImage
import com.school.sms.core.network.api.ClassSubject
import com.school.sms.core.network.api.DiaryEntry
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SendAccepted
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.theme.SchoolTheme
import com.school.sms.feature.diary.DiaryActions
import com.school.sms.feature.diary.DiaryScreen
import com.school.sms.feature.diary.DiaryState
import com.school.sms.feature.diary.Draft
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowSystemClock
import java.time.DayOfWeek
import java.time.Duration
import java.time.LocalDate

/** The diary in both languages. Pictures go to build/screens when SCREENS=1 is set. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w390dp-h844dp-xhdpi")
class DiaryScreensTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val log = mutableListOf<Any?>()
    private var state by mutableStateOf(DiaryState())

    private fun show(language: String, start: DiaryState, admin: Boolean = false) {
        state = start
        AppLanguage.choose(compose.activity, language)
        val context: Context = compose.activity.createConfigurationContext(AppLanguage.configuration(compose.activity))
        compose.setContent {
            CompositionLocalProvider(
                LocalContext provides context, LocalConfiguration provides context.resources.configuration,
                LocalLayoutDirection provides if (language == AppLanguage.URDU) LayoutDirection.Rtl else LayoutDirection.Ltr,
            ) { SchoolTheme { Page(admin) } }
        }
    }

    @Composable
    private fun Page(admin: Boolean) = DiaryScreen(
        state,
        DiaryActions(
            { state = state.copy(choosing = it) }, { s, d -> log += "${s.id} $d"; state = state.copy(choosing = false) }, { state = state.copy(draft = it) }, { log += "save" }, { log += "remove" }, { log += "send" },
            if (admin) ({ log += it }) else null, { log += "again" },
        ),
    ) { log += "back" }

    private fun picture(name: String) {
        compose.waitForIdle()
        if (System.getenv("SCREENS") != null) captureScreenRoboImage("build/screens/$name.png", RoborazziOptions(taskType = RoborazziTaskType.Record))
    }

    private val monday = LocalDate.of(2026, 12, 21)
    private val room = Section("5A", "5", "Class 5", "A", 28)
    private val subjects = listOf("Mathematics", "English", "Urdu", "Science", "Islamiat", "Computer").mapIndexed { i, s -> ClassSubject("$i", "5", s, s, i) }
    private val lines = listOf(
        DiaryLine("Mathematics", "Mathematics", "Exercise 4.2, questions 1 to 10. Learn the 12 times table.", "Bring a ruler tomorrow.", "2026-12-23"),
        DiaryLine("English", "English", "Write 5 sentences about your winter holidays.", null, "2026-12-22"),
        DiaryLine("Urdu", "Urdu", "سبق 7 پڑھیں اور سوالوں کے جواب لکھیں۔", null, null),
    )
    private fun entry(version: Int = 1, sent: Int? = null) = DiaryEntry("d", "5A", "Class 5-A", "$monday", lines, version, sent, "t", "2026-12-21T05:00:00Z")
    private val written = DiaryState(
        monday, monday, LocalDate.of(2026, 4, 1)..LocalDate.of(2027, 3, 31), setOf(DayOfWeek.SUNDAY), listOf(room, Section("5B", "5", "Class 5", "B", 20)), room,
        subjects = subjects, mine = null, maySend = true, parents = 28, entry = entry(), ready = true, loading = false,
    )

    @Test fun sendingOff() {
        show("en", written.copy(sendingOn = false))
        compose.onNodeWithText("Send diary to 28 parents (coming soon)").assertIsNotEnabled()
        picture("sending-off-diary-en")
    }

    @Test fun `the first tap asks, and only a second one sends`() {
        show("en", written)
        picture("diary-en")
        compose.onNodeWithText("Saved. Nothing goes to parents until you send.").assertIsDisplayed()
        compose.onNodeWithText("Send diary to 28 parents").performClick()
        compose.onNodeWithText("Yes, send to 28 parents").performClick() // too quick to have been read
        assertEquals(emptyList<Any?>(), log)
        picture("diary-ask-en")
        ShadowSystemClock.advanceBy(Duration.ofSeconds(1))
        compose.onNodeWithText("Yes, send to 28 parents").performClick()
        assertEquals(listOf<Any?>("send"), log)
    }

    @Test fun `before the school year it says when that starts`() {
        show("en", written.copy(notRunning = Session("s", "2027-28", "2027-04-01", "2028-03-31", true)))
        compose.onNodeWithText("starts on 1 April 2027", substring = true).assertIsDisplayed()
    }

    @Test fun `a teacher who may not send has no button for it`() {
        show("en", written.copy(maySend = false, mine = setOf("Mathematics", "Science")))
        for (text in listOf("Send diary to 28 parents", "Send to parents who missed it")) compose.onNodeWithText(text).assertDoesNotExist()
        compose.onNodeWithText("Saved. Parents have not been sent it.", substring = true).assertIsDisplayed()
        // Other subjects can be read, not changed or started.
        compose.onNodeWithText("Write 5 sentences about your winter holidays.").assertIsDisplayed()
        compose.onNodeWithContentDescription("Edit English homework").assertDoesNotExist()
        compose.onNodeWithContentDescription("Edit Mathematics homework").assertIsDisplayed()
        compose.onNodeWithText("+ Science").assertIsDisplayed()
        compose.onNodeWithText("+ Islamiat").assertDoesNotExist()
        picture("diary-teacher-en")
        state = state.copy(entry = entry(2, 1))
        compose.onNodeWithText("Changed since it was sent.", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Send the changed diary to 28 parents").assertDoesNotExist()
    }

    @Test fun `after sending it says who got it, and only the admin can look further`() {
        val sent = written.copy(entry = entry(1, 1), sent = SendAccepted("batch", 26, 2, 0))
        show("en", sent, admin = true)
        compose.onNodeWithText("On its way to 26 parents. 2 parents cannot get messages.").assertIsDisplayed()
        picture("diary-sent-en")
        compose.onNodeWithText("See who got it").performClick()
        assertEquals(listOf<Any?>("batch"), log)
        state = sent.copy(sent = null)
        compose.onNodeWithText("Send to parents who missed it").assertIsDisplayed()
        state = written.copy(entry = entry(2, 1))
        compose.onNodeWithText("Send the changed diary to 28 parents").assertIsDisplayed()
        picture("diary-changed-en")
        state = written.copy(parents = 0)
        compose.onNodeWithText("Send diary to 0 parents").assertIsNotEnabled()
    }

    @Test fun `a teacher is not offered the list of who got it`() {
        show("en", written.copy(entry = entry(1, 1), sent = SendAccepted("batch", 26, 2, 0)))
        compose.onNodeWithText("See who got it").assertDoesNotExist()
    }

    @Test fun `writing homework, and leaving asks first`() {
        show("en", written)
        compose.onNodeWithText("+ Science").performScrollTo().performClick()
        compose.onNodeWithText("Save Science").performScrollTo().performClick()
        compose.onNodeWithText("Write the homework first.").assertExists()
        picture("diary-write-wrong-en")
        assertEquals(emptyList<Any?>(), log)
        compose.onNode(hasText("Homework") and hasSetTextAction()).performTextInput("Draw the water cycle.")
        compose.onNodeWithText("Send diary to 28 parents").assertDoesNotExist() // not while something is unsaved
        compose.onNodeWithText("Hand-in date (optional)").performScrollTo().performClick()
        picture("diary-hand-in-en")
        compose.onNodeWithText("Wed 23 Dec").performClick()
        assertEquals(Draft("Science", "Science", "Draw the water cycle.", deadline = LocalDate.of(2026, 12, 23)), state.draft)
        picture("diary-write-en")
        compose.onNodeWithContentDescription("Back").performClick()
        compose.onNodeWithText("What you wrote for Science will be lost.").assertIsDisplayed()
        assertEquals(emptyList<Any?>(), log)
        compose.onAllNodesWithText("Cancel").onLast().performClick()
        compose.onNodeWithText("Save Science").performScrollTo().assertIsEnabled().performClick()
        assertEquals(listOf<Any?>("save"), log)
    }

    @Test fun `what someone else saved is shown, and removing asks`() {
        val mine = Draft("English", "English", "Write 10 sentences.", from = lines[1].copy(homework = "Write 3 sentences."))
        show("en", written.copy(draft = mine))
        compose.onNodeWithText("Write 5 sentences about your winter holidays.").performScrollTo().assertIsDisplayed()
        picture("diary-theirs-en")
        compose.onNodeWithText("Remove this homework").performScrollTo().performClick()
        assertEquals(emptyList<Any?>(), log)
        compose.onAllNodesWithText("Remove this homework").onLast().performClick()
        assertEquals(listOf<Any?>("remove"), log)
    }

    @Test fun `system back waits for the answer while sending`() {
        show("en", written.copy(busy = true))
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertFalse(compose.activity.isFinishing)
        state = state.copy(busy = false)
        compose.waitForIdle()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        assertTrue(compose.activity.isFinishing)
    }

    @Test fun `homework removed by someone else is said to be gone`() {
        show("en", written.copy(draft = Draft("Islamiat", "Islamiat", "Learn the dua.", from = DiaryLine("Islamiat", "Islamiat", "Learn", null, null))))
        compose.onNodeWithText("Someone else removed this homework just now. Saving puts it back.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Remove this homework").assertDoesNotExist()
    }

    @Test fun `another day and another class`() {
        show("en", written)
        compose.onNodeWithText("18").performClick()
        compose.onNodeWithContentDescription("Choose class: ${sectionLabel("Class 5", "A")}").performClick()
        picture("diary-choose-en")
        compose.onNodeWithText(sectionLabel("Class 5", "B")).performClick()
        compose.onNodeWithText("Open ${sectionLabel("Class 5", "B")}").performClick()
        assertEquals(listOf<Any?>("5A 2026-12-18", "5B 2026-12-21"), log)
    }

    @Test fun urdu() {
        show("ur", written)
        compose.onNodeWithText("28 والدین کو ڈائری بھیجیں").assertIsDisplayed()
        picture("diary-ur")
        state = written.copy(draft = Draft("English", "English", lines[1].homework, "", LocalDate.of(2026, 12, 22), lines[1]))
        picture("diary-write-ur")
    }

    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun smallPhoneUrdu() {
        show("ur", written)
        picture("diary-small-ur")
        compose.onNodeWithText("28 والدین کو ڈائری بھیجیں").performScrollTo().assertIsDisplayed()
        picture("diary-small-end-ur")
    }

    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    @Test fun sideways() {
        show("en", written)
        picture("diary-side-en")
        compose.onNodeWithText("Send diary to 28 parents").performScrollTo().assertIsDisplayed()
    }
}
