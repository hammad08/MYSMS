package com.school.sms

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.LayoutDirection
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.captureRoboImage
import com.school.sms.core.network.api.ImportJob
import com.school.sms.core.network.api.ImportJobStatus
import com.school.sms.core.network.api.ImportPreview
import com.school.sms.core.network.api.ImportRowError
import com.school.sms.core.network.api.ImportRowPreview
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.theme.SchoolTheme
import com.school.sms.feature.students.ImportActions
import com.school.sms.feature.students.ImportScreen
import com.school.sms.feature.students.ImportState
import com.school.sms.feature.students.ImportWork
import com.school.sms.feature.students.Note
import com.school.sms.feature.students.StudentsActions
import com.school.sms.feature.students.StudentsScreen
import com.school.sms.feature.students.StudentsState
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import com.school.sms.feature.students.R as StudentsR

/** Adding students from Excel, on a phone screen. `SCREENS=1` also writes pictures to app/build/screens/. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w390dp-h844dp-xhdpi")
class ImportScreensTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val log = mutableListOf<Any?>()

    private fun show(language: String, content: @Composable () -> Unit) {
        AppLanguage.choose(compose.activity, language)
        val context: Context = compose.activity.createConfigurationContext(AppLanguage.configuration(compose.activity))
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

    private fun import(language: String, state: ImportState) = show(language) {
        ImportScreen(state, ImportActions({ log += "sample" }, { log += "choose" }, log::add, { log += "add" }, { log += "problems" }, { log += "again" })) { log += "back" }
    }

    private fun tap(text: String) = compose.onNodeWithText(text).performClick()
    private fun scrollTo(text: String) = compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText(text, substring = true))
    private fun child(row: Int, name: String, number: String? = null) = ImportRowPreview(row, number, name, "Class 5", "A", number == null, number?.let { "s$row" })

    private val preview = ImportPreview(
        "job", "students-2026.xlsx", 415, 392, 3, 20, 392,
        listOf(
            ImportRowError(48, "WhatsApp Number", "invalid_number", "m", null), ImportRowError(131, "Class", "class_not_found", "m", "Class 9"),
            ImportRowError(302, "Student Name", "required", "m", null), ImportRowError(302, "Roll No", "twice_in_file", "m", "300, 301"),
        ),
        listOf(child(2, "Ayesha Khan"), child(3, "Bilal Raza")), listOf(child(4, "Fatima Noor", "2026-0103")),
    )
    private val job = ImportJob("job", "students-2026.xlsx", ImportJobStatus.COMMITTED, 415, 392, 0, 20, 3, "u", "2026-12-23T05:00:00Z", "2026-12-23T05:01:00Z")

    @Test fun steps() {
        import("en", ImportState())
        picture("import-en")
        tap("Download sample file")
        tap("Choose your file")
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(listOf<Any?>("sample", "choose", "back"), log)
    }

    @Test fun stepsUrdu() {
        import("ur", ImportState(note = Note(StudentsR.string.import_file_unknown_column, "Bus, Colour")))
        picture("import-ur")
    }

    @Test fun check() {
        import("en", ImportState(preview = preview))
        picture("import-check-en")
        compose.onNodeWithText("3 rows to fix in Excel").assertIsDisplayed()
        tap("Update them")
        tap("Add 392 students")
        tap("Choose the file again")
        scrollTo("Class 9"); scrollTo("300, 301")
        scrollTo("Fatima Noor")
        picture("import-check-end-en")
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(listOf<Any?>(true, "add", "choose", "again"), log)
    }

    @Test fun checkUrdu() {
        import("ur", ImportState(preview = preview, update = true))
        picture("import-check-ur")
    }

    @Test fun updating() {
        import("en", ImportState(preview = preview, update = true))
        compose.onNodeWithText("Add 392 and update 20").assertIsDisplayed()
    }

    @Test fun nobodyNew() {
        import("en", ImportState(preview = preview.copy(readyRows = 0, sampleReady = emptyList())))
        compose.onNodeWithText("There is nobody new to add in this file.").assertIsDisplayed()
        compose.onNodeWithText("Add 0 students").assertDoesNotExist()
    }

    @Test fun whileAdding() {
        import("en", ImportState(work = ImportWork.ADD, preview = preview))
        compose.onNodeWithText("Add 392 students").assertIsNotEnabled()
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(emptyList<Any?>(), log)
        picture("import-adding-en")
    }

    @Test fun choiceIsHeldAfterALostAnswer() {
        import("en", ImportState(preview = preview, note = Note(StudentsR.string.import_no_answer), unanswered = true))
        compose.onNodeWithText("Skip them").assertIsNotEnabled()
        compose.onNodeWithText("Update them").assertIsNotEnabled()
        compose.onNodeWithText("This can't be changed until the server answers. To change it, choose the file again.").assertIsDisplayed()
        tap("Add 392 students")
        assertEquals(listOf<Any?>("add"), log)
        picture("import-unanswered-en")
    }

    @Test fun done() {
        import("en", ImportState(preview = preview, done = job))
        picture("import-done-en")
        tap("Download the list of problems")
        tap("Go to the students")
        assertEquals(listOf<Any?>("problems", "back"), log)
    }

    @Test fun checkedOnThePhone() {
        import("en", ImportState(preview = preview, onPhone = true))
        compose.onNodeWithText("Checked on this phone. The school checks it again when it is uploaded.").assertIsDisplayed()
        picture("import-check-phone-en")
    }

    @Test fun keptOnThePhoneUrdu() {
        import("ur", ImportState(preview = preview, done = job, onPhone = true))
        picture("import-done-phone-ur")
    }

    @Test fun doneUrdu() {
        import("ur", ImportState(preview = preview, done = job))
        picture("import-done-ur")
    }

    @Config(qualifiers = "w640dp-h360dp-land-xhdpi", fontScale = 1.3f)
    @Test fun checkSidewaysUrdu() {
        import("ur", ImportState(preview = preview, note = Note(StudentsR.string.import_no_answer)))
        for (text in listOf("392 طلبہ شامل کریں", "فائل دوبارہ چنیں")) compose.onNodeWithText(text).assertIsDisplayed()
        picture("import-check-side-ur")
    }

    @Test fun openedFromTheStudentsByAnAdmin() {
        show("en") { StudentsScreen(StudentsState(loading = false), true, StudentsActions({}, {}, {}, {}, { log += "one" }, {}, { log += "excel" })) {} }
        picture("students-none-en")
        tap("Add students")
        tap("Add many students at once")
        tap("Add students")
        tap("Add one student")
        assertEquals(listOf<Any?>("excel", "one"), log)
    }

    @Test fun notOfferedToATeacher() {
        show("ur") { StudentsScreen(StudentsState(loading = false), false, StudentsActions({}, {}, {}, {}, {}, {}, {})) {} }
        compose.onNodeWithText("طلبہ شامل کریں").assertDoesNotExist()
    }
}
