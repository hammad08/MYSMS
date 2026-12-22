@file:OptIn(ExperimentalRoborazziApi::class)

package com.school.sms

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.core.view.WindowCompat
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.LayoutDirection
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import com.school.sms.core.database.Child
import com.school.sms.core.database.ScanAnswer
import com.school.sms.core.database.SectionRow
import com.school.sms.core.database.WaitingEntry
import com.school.sms.core.network.api.AttendanceConflict
import com.school.sms.core.network.api.AttendanceEntry
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.AttendanceStatus.ABSENT
import com.school.sms.core.network.api.AttendanceStatus.LATE
import com.school.sms.core.network.api.AttendanceStatus.LEAVE
import com.school.sms.core.network.api.AttendanceStatus.PRESENT
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.SectionDayStatus
import com.school.sms.core.network.api.TeacherAssignment
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.theme.SchoolTheme
import com.school.sms.feature.attendance.CardCamera
import com.school.sms.feature.attendance.GateScreen
import com.school.sms.feature.attendance.MarkRow
import com.school.sms.feature.attendance.MarkScreen
import com.school.sms.feature.attendance.MarkUiState
import com.school.sms.feature.attendance.SaveState
import com.school.sms.feature.attendance.WaitingScreen
import com.school.sms.feature.attendance.WaitingUiState
import com.school.sms.feature.auth.LoginScreen
import com.school.sms.feature.scanner.Frame
import com.school.sms.feature.auth.LoginUiState
import com.school.sms.feature.home.HomeScreen
import com.school.sms.feature.home.PhoneState
import com.school.sms.feature.home.TodayState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalDate
import com.school.sms.feature.auth.R as AuthR

/** Draws the screens in both languages. Pictures go to build/screens when SCREENS=1 is set. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w390dp-h844dp-xhdpi")
class ScreensTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun show(language: String, content: @Composable () -> Unit) {
        AppLanguage.choose(compose.activity, language)
        val context: Context = AppLanguage.wrap(compose.activity)
        compose.setContent {
            CompositionLocalProvider(
                LocalContext provides context,
                LocalConfiguration provides context.resources.configuration,
                LocalLayoutDirection provides if (language == AppLanguage.URDU) LayoutDirection.Rtl else LayoutDirection.Ltr,
            ) { SchoolTheme(content) }
        }
    }

    private fun picture(name: String) {
        if (System.getenv("SCREENS") != null) compose.onRoot().captureRoboImage("build/screens/$name.png", RoborazziOptions(taskType = RoborazziTaskType.Record))
    }

    private fun me(role: Role, permissions: List<String> = emptyList(), sections: List<String> = emptyList()) =
        Me("u", "Ms. Nadia Hussain", null, role, "s", "Al-Noor Public School", Language.EN, permissions, sections.map { TeacherAssignment(it, "u", null, it, it, "m", "Mathematics") })

    private fun day(count: Int, vararg open: Int) = TodayState.Loaded(
        AttendanceDayStatus("2026-12-21", false, (0 until count).map { SectionDayStatus("$it", "Class ${it / 2 + 1}", if (it % 2 == 0) "A" else "B", it !in open) }),
    )

    @Composable
    private fun Home(me: Me, today: TodayState, onOpen: (Route) -> Unit = {}, phone: PhoneState = PhoneState(), onRetry: () -> Unit = {}) =
        HomeScreen(me, today, phone, onOpen, onRetry, {}, {}, LocalDate.of(2026, 12, 21))

    @Test fun signIn() {
        show("en") { LoginScreen(LoginUiState(email = "sara@alnoor.example", message = AuthR.string.auth_wrong), {}, {}, {}, {}) }
        compose.onNodeWithText("The email or password is wrong.").assertIsDisplayed()
        picture("login-en")
    }

    @Test fun signInUrdu() {
        show("ur") { LoginScreen(LoginUiState(), {}, {}, {}, {}) }
        compose.onNodeWithText("سائن ان کریں").assertIsDisplayed()
        picture("login-ur")
    }

    @Test fun adminHome() {
        val opened = mutableListOf<Route>()
        show("en") { Home(me(Role.ADMIN), day(14, 8, 9, 10, 11), opened::add) }
        compose.onNodeWithText("Monday, 21 December").assertIsDisplayed()
        compose.onNodeWithText("10 of 14 classes marked. Left: ${sectionLabel("Class 5", "A")}, ${sectionLabel("Class 5", "B")}, ${sectionLabel("Class 6", "A")} and 1 more").assertIsDisplayed()
        compose.onNodeWithText("Send reports").performClick()
        compose.onNodeWithText("Send notice").performClick()
        assertEquals(listOf(Route.SendReportsWizard, Route.SendNoticeCompose), opened)
        picture("home-admin-en")
    }

    @Test fun adminHomeUrdu() {
        show("ur") { Home(me(Role.ADMIN), day(14, 8, 9)) }
        compose.onNodeWithText("رپورٹ بھیجیں").assertIsDisplayed()
        picture("home-admin-ur")
    }

    /** 720 x 1280 with large letters: attendance can be started without scrolling. */
    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun adminHomeSmallPhone() {
        show("en") { Home(me(Role.ADMIN), day(14, 8, 9, 10, 11), phone = PhoneState(waiting = 2, toCheck = 1)) }
        for (text in listOf("Scan cards", "Mark by hand", "Send reports", "Send notice")) compose.onNodeWithText(text).assertIsDisplayed()
        picture("home-small-en")
    }

    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun adminHomeSmallPhoneUrdu() {
        show("ur") { Home(me(Role.ADMIN), day(2)) }
        picture("home-small-ur")
        for (text in listOf("کارڈ سکین کریں", "رپورٹ بھیجیں")) compose.onNodeWithText(text).assertIsDisplayed()
    }

    @Test fun teacherHome() {
        show("en") { Home(me(Role.TEACHER, listOf("diary.send_scoped"), listOf("Class 5 A")), day(1, 0), phone = PhoneState(3, 1)) }
        compose.onNodeWithText("${sectionLabel("Class 1", "A")} is not marked yet").assertIsDisplayed()
        compose.onNodeWithText("Send today’s diary").assertIsDisplayed()
        compose.onNodeWithText("Send reports").assertDoesNotExist()
        picture("home-teacher-en")
    }

    @Test fun teacherWhoMayNotSendHasNoSendPanelAndOfflineCanBeRetried() {
        var retried = 0
        show("en") { Home(me(Role.TEACHER, sections = listOf("Class 5 A")), TodayState.Failed(offline = true), onRetry = { retried++ }) }
        compose.onNodeWithText("Send to parents on WhatsApp").assertDoesNotExist()
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, retried)
    }

    private val children = listOf("Ayesha Khan", "Bilal Raza", "Fatima Noor", "Hamza Ali", "Zainab Ali", "Usman Tariq", "Sana Malik", "Ali Hassan", "Muhammad Abdullah Siddiqui")
    private fun marking() = MarkUiState(
        sections = (1..8).flatMap { c -> listOf("A", "B").map { SectionRow("u", "$c$it", 0, "Class $c", it) } },
        section = SectionRow("u", "5A", 0, "Class 5", "A"), date = LocalDate.of(2026, 12, 21), today = LocalDate.of(2026, 12, 21), loading = false, touched = true, canScan = true,
        rows = children.mapIndexed { i, n -> MarkRow(Child("$i", i + 1, n, null, null), listOf(PRESENT, PRESENT, ABSENT, LATE, PRESENT, LEAVE)[i % 6]) },
    )

    private val camera: CardCamera = { _, modifier -> Box(modifier, contentAlignment = Alignment.Center) { Frame() } }
    private fun scanning(last: ScanAnswer) = marking().let { m ->
        m.copy(scanning = true, canScan = true, lastScan = last, rows = m.rows.mapIndexed { i, r -> r.copy(open = i % 3 == 2 || i > 5) })
    }
    private val at = "2026-12-21T03:05:00Z"

    @Test fun scanInClass() {
        val present = mutableListOf<String>()
        show("en") { Mark(scanning(ScanAnswer.Marked("Ayesha Khan", 1, PRESENT, at, onPhone = false)), onPresent = { present += it }) }
        compose.onNodeWithText("5 not scanned yet").assertIsDisplayed()
        compose.onAllNodesWithText("Present")[0].performClick()
        assertEquals(listOf("2"), present)
        picture("scan-en")
    }

    @Test fun scanUrdu() {
        show("ur") { Mark(scanning(ScanAnswer.Already("Hamza Ali", LATE, at))) }
        picture("scan-ur")
    }

    @Test fun gate() {
        show("en") { GateScreen(ScanAnswer.Refused("old_version", "Bilal Raza"), listOf(), camera, {}, {}, {}, {}) }
        compose.onNodeWithText("This card was replaced. Use the new card.").assertIsDisplayed()
        picture("gate-en")
    }

    @Test fun gateUrduWithoutInternet() {
        fun row(n: Int, problem: String? = null) = WaitingEntry("$n", "u", "$n", "2026-12-21", "", PRESENT, at, null, "", problem)
        show("ur") { GateScreen(ScanAnswer.Marked(null, null, PRESENT, at, onPhone = true), listOf(row(1), row(2), row(3, "old_version")), camera, {}, {}, {}, {}) }
        picture("gate-ur")
    }

    @Composable
    private fun Mark(state: MarkUiState, onSave: (String?, () -> Unit) -> Unit = { _, _ -> }, onBack: () -> Unit = {}, onPresent: (String) -> Unit = {}) = MarkScreen(state, { _, _ -> }, onSave, {}, {}, { _, _ -> }, onBack, camera, {}, {}, onPresent)

    @Test fun markByHand() {
        show("en") { Mark(marking()) }
        compose.onNodeWithText("Not saved yet").assertIsDisplayed()
        picture("attendance-en")
    }

    @Test fun markByHandUrdu() {
        show("ur") { Mark(marking().copy(save = SaveState.OnPhone("2026-12-21T03:12:00Z"), touched = false)) }
        compose.onNodeWithText("محفوظ").assertIsDisplayed()
        picture("attendance-ur")
    }

    @Test fun leavingAsksFirstAndSaves() {
        var left = 0
        var saves = 0
        show("en") { Mark(marking(), { _, then -> saves++; then() }, { left++ }) }
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(0, left)
        screen("attendance-leave-en")
        compose.onNodeWithText("Save and leave").performClick()
        assertEquals(1 to 1, saves to left)
    }

    @Test fun askForAReason() {
        show("en") { Mark(marking().copy(askReasonFor = 2)) }
        screen("attendance-reason-en")
        val sheet = org.robolectric.shadows.ShadowDialog.getLatestDialog().window!!
        assertFalse("dark icons on the blue header", WindowCompat.getInsetsController(sheet, sheet.decorView).isAppearanceLightStatusBars)
        compose.onNodeWithText("Save the change").performClick()
        compose.onNodeWithText("Reason").assertIsDisplayed() // too short: the question stays
    }

    @Test fun chooseClass() {
        show("en") { Mark(marking().copy(choosing = true)) }
        screen("attendance-choose-en")
    }

    @Test fun waitingAndMarkedTwice() {
        val settled = waiting("en")
        compose.onNodeWithText("Change to Late").performClick()
        assertEquals(listOf(LATE), settled)
        picture("attendance-waiting-en")
    }

    @Test fun waitingUrdu() {
        waiting("ur")
        picture("attendance-waiting-ur")
    }

    private fun waiting(language: String): List<AttendanceStatus> {
        fun row(n: Int, name: String, status: AttendanceStatus, problem: String? = null) = WaitingEntry("$n", "u", "$n", "2026-12-21", "5A", status, "2026-12-21T03:1$n:00Z", n, name, problem)
        val kept = AttendanceEntry("e", "n", "2", "Bilal Raza", 2, "2026-12-19", PRESENT, AttendanceSource.QR, "2026-12-19T03:01:00Z", "x", "Ms. Nadia", null, false, null, null)
        val settled = mutableListOf<AttendanceStatus>()
        show(language) {
            WaitingScreen(
                WaitingUiState(listOf(row(4, "Hamza Ali", LATE), row(9, "Danish Raza", ABSENT)), listOf(row(6, "Usman Tariq", LEAVE, "not_enrolled")), listOf(AttendanceConflict("c", "2", "Bilal Raza", "2026-12-19", kept, LATE, AttendanceSource.MANUAL, "2026-12-19T03:09:00Z", false))),
                { _, s -> settled += s }, {}, {},
            )
        }
        return settled
    }

    /** With the panels that lie over the screen. */
    private fun screen(name: String) {
        compose.waitForIdle()
        if (System.getenv("SCREENS") != null) captureScreenRoboImage("build/screens/$name.png", RoborazziOptions(taskType = RoborazziTaskType.Record))
    }
}
