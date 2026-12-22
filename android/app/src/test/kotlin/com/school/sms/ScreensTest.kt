package com.school.sms

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.LayoutDirection
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.captureRoboImage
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
import com.school.sms.feature.auth.LoginScreen
import com.school.sms.feature.auth.LoginUiState
import com.school.sms.feature.home.HomeScreen
import com.school.sms.feature.home.TodayState
import org.junit.Assert.assertEquals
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
    private fun Home(me: Me, today: TodayState, onOpen: (Route) -> Unit = {}, onRetry: () -> Unit = {}) =
        HomeScreen(me, today, onOpen, onRetry, {}, {}, LocalDate.of(2026, 12, 21))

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

    @Test fun teacherHome() {
        show("en") { Home(me(Role.TEACHER, listOf("diary.send_scoped"), listOf("Class 5 A")), day(1, 0)) }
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
}
