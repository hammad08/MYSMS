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
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.LayoutDirection
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.captureRoboImage
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.School
import com.school.sms.core.network.api.StaffUser
import com.school.sms.core.network.api.StaffUserRole
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.theme.SchoolTheme
import com.school.sms.feature.schools.NewLogin
import com.school.sms.feature.schools.SchoolActions
import com.school.sms.feature.schools.SchoolData
import com.school.sms.feature.schools.SchoolScreen
import com.school.sms.feature.schools.SchoolsScreen
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The platform owner's screens in both languages. Pictures go to build/screens when SCREENS=1 is set. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class, qualifiers = "w390dp-h844dp-xhdpi")
class SchoolsScreensTest {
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
    private fun picture(name: String) { if (System.getenv("SCREENS") != null) compose.onRoot().captureRoboImage("build/screens/$name.png", RoborazziOptions(taskType = RoborazziTaskType.Record)) }

    private fun school(name: String, active: Boolean = true) = School(name, name, Language.EN, active, null, true, 4, null, "08:30", null, "2026-12-22T09:00:00Z")
    private val schools = PageState(listOf(school("Al-Noor Public School"), school("Green Valley School"), school("Hill School", active = false)), loading = false)
    private val hina = StaffUser("a", "Hina Shah", "hina@greenvalley.example", null, StaffUserRole.ADMIN, Language.EN, true, "2026-12-22T09:00:00Z", false, false, false)
    private val green = PageState(SchoolData(schools.data!![1], listOf(hina)), loading = false)
    private val login = NewLogin("Green Valley School", "Hina Shah", "hina@greenvalley.example", "Kmp7-xr4t-9wqz")
    private val nothing = SchoolActions({ _, _, _, _ -> }, { _, _, _ -> }, { _, _ -> }, {})

    @Test fun theListInBothLanguages() {
        var opened = ""
        show("en") { SchoolsScreen(schools, { opened = it }, {}, {}, {}) }
        picture("schools-en")
        compose.onNodeWithText("Green Valley School").performClick()
        assertEquals("Green Valley School", opened)
        compose.onNodeWithText("Add a school").performClick()
        assertEquals("new", opened)
    }
    @Test fun theListUrdu() { show("ur") { SchoolsScreen(schools, {}, {}, {}, {}) }; picture("schools-ur") }

    @Test fun aSchoolNeedsANameAndAnAdminWithAnEmail() {
        val made = mutableListOf<Any>()
        show("en") { SchoolScreen(PageState(SchoolData(null), loading = false), null, SchoolActions({ s, l, n, e -> made.addAll(listOf(s, l, n, e)) }, { _, _, _ -> }, { _, _ -> }, {}), {}, {}) }
        fun type(label: String, text: String) = compose.onNode(hasText(label) and hasSetTextAction()).performScrollTo().performTextInput(text)
        type("School name", "Green Valley School")
        type("Admin’s name", "Hina Shah")
        type("Email for signing in", "hina@greenvalley")
        compose.onNodeWithText("Add school and make login").assertIsNotEnabled()
        type("Email for signing in", ".example")
        picture("school-new-en")
        compose.onNodeWithText("Add school and make login").assertIsEnabled().performClick()
        assertEquals(listOf<Any>("Green Valley School", Language.EN, "Hina Shah"), made.take(3))
    }
    @Test fun newSchoolUrdu() { show("ur") { SchoolScreen(PageState(SchoolData(null), loading = false), null, nothing, {}, {}) }; picture("school-new-ur") }

    @Test fun theLoginIsShownOnce() {
        show("en") { SchoolScreen(green, login, nothing, {}, {}) }
        compose.onNodeWithText("Kmp7-xr4t-9wqz").assertIsDisplayed()
        picture("school-login-en")
    }
    @Test fun theLoginUrdu() { show("ur") { SchoolScreen(green, login, nothing, {}, {}) }; picture("school-login-ur") }

    /** The school was added, and then the connection broke. */
    @Test fun theLoginIsShownEvenWhenThePageCouldNotLoad() {
        show("en") { SchoolScreen(PageState(SchoolData(null), loading = false), login, nothing, {}, {}) }
        compose.onNodeWithText("Kmp7-xr4t-9wqz").assertIsDisplayed()
    }

    @Test fun withoutALoginThereIsNoPassword() {
        show("en") { SchoolScreen(green, null, nothing, {}, {}) }
        compose.onNodeWithText("Send login").assertDoesNotExist()
        compose.onNodeWithText("New password").performClick()
        compose.onNodeWithText("Make a new password for Hina Shah?").assertExists()
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi") fun smallPhoneUrdu() { show("ur") { SchoolScreen(green, login, nothing, {}, {}) }; picture("school-login-small-ur") }
}
