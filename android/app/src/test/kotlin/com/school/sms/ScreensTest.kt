@file:OptIn(ExperimentalRoborazziApi::class)

package com.school.sms

import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.Correction
import com.school.sms.core.database.DiaryChange
import com.school.sms.core.database.MarkChange
import com.school.sms.core.database.SetupStep
import com.school.sms.core.database.StudentStep
import com.school.sms.feature.attendance.WaitingActions
import java.time.Duration
import java.time.Instant
import com.school.sms.core.network.api.StatusCounts
import com.school.sms.core.network.api.MonthlyReport
import com.school.sms.core.network.api.MonthlyReportRow
import com.school.sms.core.network.api.StudentAttendanceReport
import com.school.sms.core.network.api.DailyReport
import com.school.sms.core.network.api.DailyReportCounts
import com.school.sms.feature.attendance.ReportKind
import com.school.sms.feature.attendance.ReportsState
import com.school.sms.feature.attendance.ReportsActions
import com.school.sms.feature.attendance.ReportsScreen
import com.school.sms.feature.attendance.Pupil
import com.school.sms.core.network.api.ClassSubject
import com.school.sms.core.network.api.CumulativeSubject
import com.school.sms.core.network.api.GradeBand
import com.school.sms.core.network.api.GradingPreset
import com.school.sms.core.network.api.GradingScheme
import com.school.sms.core.network.api.MarkEntryView
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.api.MarksSheetStudent
import com.school.sms.core.network.api.MarksSheetSubject
import com.school.sms.core.network.api.Outcome
import com.school.sms.core.network.api.PublicationStatus
import com.school.sms.core.network.api.PublicationStatusStatus
import com.school.sms.core.network.api.SectionResult
import com.school.sms.core.network.api.StudentResult
import com.school.sms.core.network.api.SubjectResult
import com.school.sms.core.network.api.TermStatus
import com.school.sms.feature.exams.Cell
import com.school.sms.feature.exams.ExamsActions
import com.school.sms.feature.exams.ExamsScreen
import com.school.sms.feature.exams.ExamsState
import com.school.sms.feature.exams.GradeLimitsScreen
import com.school.sms.feature.exams.Grading
import com.school.sms.feature.exams.GradingScreen
import com.school.sms.feature.exams.Mark
import com.school.sms.feature.exams.MarkLine
import com.school.sms.feature.exams.MarksActions
import com.school.sms.feature.exams.MarksScreen
import com.school.sms.feature.exams.MarksState
import com.school.sms.feature.exams.MaxMarks
import com.school.sms.feature.exams.MaxMarksScreen
import com.school.sms.feature.exams.Note
import com.school.sms.feature.exams.ResultsActions
import com.school.sms.feature.exams.ResultsScreen
import com.school.sms.feature.exams.StudentResultScreen
import com.school.sms.feature.exams.R as MarksR
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.performScrollToIndex
import com.school.sms.core.network.api.HomeDiary
import com.school.sms.core.network.api.HomeMarks
import com.school.sms.core.network.api.HomeSchool
import com.school.sms.core.network.api.HomeSummary
import com.school.sms.core.ui.components.LocalTabRoot
import com.school.sms.core.ui.components.TabBar
import com.school.sms.core.ui.nav.Role as NavRole
import com.school.sms.core.ui.nav.RouteCatalog
import com.school.sms.feature.attendance.AttendanceTabScreen
import com.school.sms.feature.attendance.AttendanceTabState
import com.school.sms.feature.attendance.CardsActions
import com.school.sms.feature.attendance.CardsScreen
import com.school.sms.feature.attendance.CardsState
import com.school.sms.feature.attendance.ScannedChild
import com.school.sms.feature.attendance.ScannedClass
import java.time.DayOfWeek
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
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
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
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import com.school.sms.core.network.api.AdmissionNumbering
import com.school.sms.core.network.api.AdmissionNumberPreview
import com.school.sms.core.network.api.AttendanceSettings
import com.school.sms.core.network.api.AuditLog
import com.school.sms.core.network.api.School
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.StaffUser
import com.school.sms.core.network.api.StaffUserRole
import com.school.sms.core.network.api.Subject
import com.school.sms.feature.settings.AttendanceTimesScreen
import com.school.sms.feature.settings.AuditFilter
import com.school.sms.feature.settings.AuditScreen
import com.school.sms.feature.settings.AuditUiState
import com.school.sms.feature.settings.AuditWhen
import com.school.sms.feature.settings.ClassActions
import com.school.sms.feature.settings.ClassesScreen
import com.school.sms.feature.settings.ClassList
import com.school.sms.feature.settings.MaySend
import com.school.sms.feature.settings.Numbering
import com.school.sms.feature.settings.NumberingScreen
import com.school.sms.feature.settings.Overview
import com.school.sms.feature.settings.SessionActions
import com.school.sms.feature.settings.SessionsScreen
import com.school.sms.feature.settings.SettingsScreen
import com.school.sms.core.ui.page.PageState
import com.school.sms.feature.settings.SubjectList
import com.school.sms.feature.settings.SubjectsScreen
import com.school.sms.feature.settings.SchoolScreen
import com.school.sms.feature.settings.TeacherActions
import com.school.sms.feature.settings.TeacherData
import com.school.sms.feature.settings.TeacherRow
import com.school.sms.feature.settings.TeacherScreen
import com.school.sms.feature.settings.TeachersScreen
import com.school.sms.core.ui.R as UiR
import androidx.compose.ui.test.assertIsOff
import com.school.sms.core.network.api.Enrollment
import com.school.sms.core.network.api.Gender
import com.school.sms.feature.exams.ResultPaper
import com.school.sms.feature.exams.ResultPages
import com.school.sms.core.database.SendStep
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.feature.students.CardData
import com.school.sms.feature.students.CardScreen
import com.school.sms.feature.students.CardSheet
import com.school.sms.feature.students.PrintedCard
import com.school.sms.feature.students.FormData
import com.school.sms.feature.students.StudentForm
import com.school.sms.feature.students.StudentFormScreen
import com.school.sms.feature.students.StudentPage
import com.school.sms.feature.students.StudentScreen
import com.school.sms.feature.students.StudentsActions
import com.school.sms.feature.students.StudentsScreen
import com.school.sms.feature.students.StudentsState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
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

    private fun me(role: Role, permissions: List<String> = emptyList(), sections: List<String> = emptyList(), sendingOn: Boolean = true) =
        Me("u", "Ms. Nadia Hussain", null, role, "s", "Al-Noor Public School", Language.EN, permissions, sections.map { TeacherAssignment(it, "u", null, it, it, "m", "Mathematics") }, sendingOn = sendingOn)

    private fun day(count: Int, vararg open: Int) = TodayState.Loaded(
        AttendanceDayStatus("2026-12-21", false, (0 until count).map { SectionDayStatus("$it", "Class ${it / 2 + 1}", if (it % 2 == 0) "A" else "B", it !in open, StatusCounts(27, 1, 1, 0).takeIf { _ -> it !in open }) }),
    )
    private val school = HomeSchool(true, 14, 14, 6, 412, 3, 1, "Sara Ahmed")
    private val schoolWork = HomeSummary("2026-12-21", emptyList(), emptyList(), school)
    private val teacherWork = HomeSummary(
        "2026-12-21", listOf(HomeDiary("0", "Class 1", "A", 5, 2), HomeDiary("1", "Class 1", "B", 1, 1)), listOf(HomeMarks("0", "Class 1", "A", "m", "Mathematics", 1, 6, 28)), null,
    )

    /** A screen as it stands in the app, with the tabs below it. */
    @Composable
    private fun WithTabs(role: NavRole, tab: Route, content: @Composable () -> Unit) = Column {
        Box(Modifier.weight(1f)) { CompositionLocalProvider(LocalTabRoot provides true, content = content) }
        TabBar(RouteCatalog.tabs(role), tab, role == NavRole.TEACHER) {}
    }

    @Composable
    private fun Home(me: Me, today: TodayState, onOpen: (String) -> Unit = {}, phone: PhoneState = PhoneState(), work: HomeSummary? = null, onRetry: () -> Unit = {}) =
        WithTabs(if (me.role == Role.ADMIN) NavRole.ADMIN else NavRole.TEACHER, Route.Home) { HomeScreen(me, today, phone, work, onOpen, onRetry, {}, {}, LocalDate.of(2026, 12, 21)) }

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
        val opened = mutableListOf<String>()
        show("en") { Home(me(Role.ADMIN), day(14, 8, 9, 10, 11, 12), opened::add, work = schoolWork) }
        picture("home-admin-en")
        compose.onNodeWithText("Monday, 21 December").assertIsDisplayed()
        compose.onNodeWithText("9 of 14 classes have taken attendance today.").assertIsDisplayed()
        compose.onNodeWithText("252").assertIsDisplayed() // who came late is here
        for (text in listOf("Teachers", "Classes", "Diary", "Settings", "5 classes not marked yet", "1 notice to check", "3 students’ parents get no messages", "Send result cards", "Send a notice"))
            compose.onNodeWithText(text).performScrollTo().performClick()
        assertEquals(
            listOf(
                Route.SettingsTeachers, Route.SettingsStructure, Route.DiaryPicker, Route.SettingsHome, Route.AttendanceHome, Route.SendNoticeCompose, Route.StudentsUnreachable, Route.SendReportsWizard,
            ).map { it.pattern } + "send-notice/write/new",
            opened,
        )
        compose.onNodeWithText("${sectionLabel("Class 5", "A")}, ${sectionLabel("Class 5", "B")}, ${sectionLabel("Class 6", "A")}, ${sectionLabel("Class 6", "B")} and 1 more").assertExists()
    }

    @Test fun adminHomeUrdu() {
        show("ur") { Home(me(Role.ADMIN), day(14, 8, 9), work = schoolWork) }
        compose.onNodeWithText("طلبہ کے کارڈ سکین کریں").assertIsDisplayed()
        picture("home-admin-ur")
    }

    /** 720 x 1280 with large letters: scanning can be started without scrolling, and all tabs have their names. */
    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun adminHomeSmallPhone() {
        show("en") { Home(me(Role.ADMIN), day(14, 8, 9, 10, 11), phone = PhoneState(waiting = 2, twice = 1), work = schoolWork) }
        for (text in listOf("Scan student cards", "Teachers", "Home", "Students", "Attendance", "Exams", "Messages")) compose.onNodeWithText(text).assertIsDisplayed()
        picture("home-small-en")
        compose.onNodeWithText("1 student was marked twice").performScrollTo().assertIsDisplayed()
    }

    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun adminHomeSmallPhoneUrdu() {
        show("ur") { Home(me(Role.ADMIN), day(2), work = schoolWork) }
        picture("home-small-ur")
        compose.onNodeWithText("طلبہ کے کارڈ سکین کریں").assertIsDisplayed()
    }

    /** On its side, the phone shows today on one half and what is left to do on the other. */
    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    @Test fun adminHomeSideways() {
        show("en") { Home(me(Role.ADMIN), day(14, 8, 9, 10, 11), phone = PhoneState(refused = 1), work = schoolWork) }
        picture("home-side-en")
        for (text in listOf("Scan student cards", "Needs your attention", "1 entry needs a decision", "Messages")) compose.onNodeWithText(text).assertIsDisplayed()
    }

    /** Nothing about today for a school without classes, but what to do next. */
    @Test fun aNewSchoolIsSetUpStepByStep() {
        val opened = mutableListOf<String>()
        show("en") { Home(me(Role.ADMIN), day(0), opened::add, work = schoolWork.copy(school = HomeSchool(true, 3, 0, 0, 0, 0, 0, null))) }
        picture("home-setup-en")
        compose.onNodeWithText("2 of 5 steps done. Take them in order.").assertIsDisplayed()
        compose.onNodeWithText("Scan student cards").assertDoesNotExist()
        compose.onNodeWithText("3. Subjects").performClick()
        assertEquals(listOf(Route.SettingsSubjects.pattern), opened)
    }

    @Test fun aNewSchoolUrdu() {
        show("ur") { Home(me(Role.ADMIN), day(0), work = schoolWork.copy(school = HomeSchool(false, 0, 0, 0, 0, 0, 0, null))) }
        picture("home-setup-ur")
    }

    /** An older server does not know what is left to do; the rest of Home stays. */
    @Test fun adminHomeWithoutTheListOfWork() {
        show("en") { Home(me(Role.ADMIN), day(3)) }
        compose.onNodeWithText("All classes have taken attendance today.").assertIsDisplayed()
        compose.onNodeWithText("Nothing is waiting for you.").assertDoesNotExist()
    }

    @Test fun teacherHome() {
        val opened = mutableListOf<String>()
        show("en") { Home(me(Role.TEACHER, listOf("diary.send_scoped"), listOf("Class 5 A")), day(2, 0), opened::add, PhoneState(3, twice = 1), teacherWork) }
        picture("home-teacher-en")
        for (hidden in listOf("Send result cards", "Send a notice", "Manage school")) compose.onNodeWithText(hidden).assertDoesNotExist()
        for (text in listOf("Not marked yet", "2 of 5 subjects written", "Term 1: 6 of 28 students left", "Send today’s homework", "Write a notice")) compose.onNodeWithText(text).performScrollTo().performClick()
        assertEquals(listOf("attendance/class/0", "diary/of/0", "exams/term/1/marks/0/m", "diary", "send-notice"), opened)
    }

    @Test fun teacherSeesAButtonForEverythingTheyMaySend() {
        val opened = mutableListOf<String>()
        val all = listOf("results.send_scoped", "diary.send_scoped", "notices.send_scoped")
        show("en") { Home(me(Role.TEACHER, all, listOf("Class 5 A")), day(1, 0), opened::add) }
        picture("home-teacher-all-en")
        for (button in listOf("Send result cards", "Send a notice", "Send today’s homework")) compose.onNodeWithText(button).performScrollTo().performClick()
        assertEquals(listOf(Route.SendReportsWizard, Route.SendNoticeCompose, Route.DiaryPicker).map { it.pattern }, opened)
        compose.onNodeWithText("Write a notice").assertDoesNotExist()
    }

    @Test fun teacherWhoMaySendOnlyResults() {
        show("ur") { Home(me(Role.TEACHER, listOf("results.send_scoped"), listOf("Class 5 A")), day(1, 0), work = teacherWork) }
        for (hidden in listOf("نوٹس بھیجیں", "آج کا ہوم ورک بھیجیں")) compose.onNodeWithText(hidden).assertDoesNotExist()
        picture("home-teacher-results-ur")
        compose.onNodeWithText("رزلٹ کارڈ بھیجیں").performScrollTo().assertIsDisplayed()
    }

    @Test fun offlineCanBeRetriedAndScanningStillWorks() {
        var retried = 0
        val opened = mutableListOf<String>()
        show("en") { Home(me(Role.TEACHER, sections = listOf("Class 5 A")), TodayState.Failed(offline = true), opened::add, onRetry = { retried++ }) }
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, retried)
        compose.onNodeWithText("Scan student cards").performClick()
        assertEquals(listOf(Route.Scanner.pattern), opened)
    }

    // ---- the scanner for all classes
    private fun room(n: Int, s: String) = SectionRow("u", "$n$s", n, "Class $n", s)
    private fun line(names: List<String>, came: Int) = names.mapIndexed { i, n -> MarkRow(Child(n, i + 1, n, null, null), if (i < came) PRESENT else ABSENT) }
    private val cards = CardsState(
        listOf(room(4, "B"), room(5, "A"), room(6, "A")), LocalDate.of(2026, 12, 21), last = ScanAnswer.Marked("Ayesha Khan", 1, PRESENT, "2026-12-21T03:05:00Z", onPhone = false, room(5, "A")),
        scanned = listOf(ScannedChild("1", "Ayesha Khan", room(5, "A"), PRESENT), ScannedChild("2", "Hamza Ali", room(4, "B"), PRESENT), ScannedChild("3", "Omar Farooq", room(6, "A"), LATE)),
    )

    @Composable
    private fun Cards(state: CardsState, log: MutableList<Any?> = mutableListOf()) = CardsScreen(state, camera, CardsActions({}, { log += "done" }, { log += "more" }, { log += "save " + it.sectionId }, { log += "open " + it.sectionId })) { log += "back" }

    @Test fun scanAnyClass() {
        val log = tapped { Cards(cards, it) }
        picture("scan-any-en")
        compose.onNodeWithText("3 scanned").assertIsDisplayed()
        compose.onNodeWithText("Omar Farooq").assertIsDisplayed()
        compose.onNodeWithText("Done: see who is absent").performClick()
        assertEquals(listOf<Any?>("done"), log)
    }

    @Test fun scanAnyClassUrdu() { show("ur") { Cards(cards) }; picture("scan-any-ur") }

    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    @Test fun scanAnyClassSideways() { show("en") { Cards(cards) }; picture("scan-any-side-en"); compose.onNodeWithText("Done: see who is absent").assertIsDisplayed() }

    private fun afterScanning() = cards.copy(checking = true, classes = listOf(
        ScannedClass(room(4, "B"), line(children.take(5), 5), arriving = false, saved = true), ScannedClass(room(5, "A"), line(children, 7), arriving = false), ScannedClass(room(6, "A"), line(children, 2), arriving = true),
    ))

    /** Nobody of a class that is still arriving is made absent with one tap. */
    @Test fun whoIsAbsent() {
        val log = tapped { Cards(afterScanning(), it) }
        picture("scan-absent-en")
        compose.onNodeWithText("Absent: Ali Hassan, Muhammad Abdullah Siddiqui").assertIsDisplayed()
        compose.onNodeWithText("Save ${sectionLabel("Class 5", "A")}").performClick()
        for (n in listOf("4" to "B", "6" to "A")) compose.onNodeWithText("Save ${sectionLabel("Class ${n.first}", n.second)}").assertDoesNotExist()
        compose.onNodeWithText("Open ${sectionLabel("Class 6", "A")}").performClick()
        compose.onNodeWithText("Scan more cards").performClick()
        assertEquals(listOf<Any?>("save 5A", "open 6A", "more"), log)
    }

    @Test fun whoIsAbsentUrdu() { show("ur") { Cards(afterScanning()) }; picture("scan-absent-ur") }

    @Test fun attendanceTab() {
        val opened = mutableListOf<String>()
        show("en") { WithTabs(NavRole.ADMIN, Route.AttendanceHome) { AttendanceTabScreen(AttendanceTabState(rooms(), known = true), opened::add, {}, LocalDate.of(2026, 12, 21)) } }
        picture("attendance-tab-en")
        compose.onNodeWithText("Scan student cards").performClick()
        compose.onNodeWithText(sectionLabel("Class 1", "B")).performClick()
        compose.onNodeWithText("Attendance history").performScrollTo().performClick()
        assertEquals(listOf("scanner", "attendance/class/1", "attendance/reports"), opened)
    }

    private val nextYear = Session("y", "2027", "2027-01-01", "2027-12-31", true)

    @Test fun attendanceTabBeforeTheSchoolYear() {
        show("en") { WithTabs(NavRole.ADMIN, Route.AttendanceHome) { AttendanceTabScreen(AttendanceTabState(emptyList(), known = true, year = nextYear), {}, {}, LocalDate.of(2026, 12, 25)) } }
        compose.onNodeWithText("starts on 1 January 2027", substring = true).assertExists()
        picture("attendance-tab-before-year-en")
    }

    @Test fun attendanceTabBeforeTheSchoolYearUrdu() {
        show("ur") { WithTabs(NavRole.ADMIN, Route.AttendanceHome) { AttendanceTabScreen(AttendanceTabState(emptyList(), known = true, year = nextYear), {}, {}, LocalDate.of(2026, 12, 25)) } }
        picture("attendance-tab-before-year-ur")
    }

    @Test fun attendanceTabUrduOffline() {
        show("ur") { WithTabs(NavRole.TEACHER, Route.AttendanceHome) { AttendanceTabScreen(AttendanceTabState(rooms().take(3), message = com.school.sms.feature.attendance.R.string.tab_offline), {}, {}, LocalDate.of(2026, 12, 21)) } }
        picture("attendance-tab-offline-ur")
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

    /** The phone on its side: the camera, who was scanned, the list and the button are all there. */
    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    @Test fun scanSideways() {
        show("en") { Mark(scanning(ScanAnswer.Marked("Ayesha Khan", 1, PRESENT, at, onPhone = false))) }
        for (text in listOf("Ayesha Khan", "5 not scanned yet", "Next: check 5 absent")) compose.onNodeWithText(text, substring = true).assertIsDisplayed()
        picture("scan-side-en")
    }

    @Config(qualifiers = "w640dp-h360dp-land-xhdpi", fontScale = 1.3f)
    @Test fun scanSidewaysSmallUrdu() {
        show("ur") { Mark(scanning(ScanAnswer.Already("Hamza Ali", LATE, at))) }
        picture("scan-side-small-ur")
    }

    @Config(qualifiers = "w640dp-h360dp-land-xhdpi")
    @Test fun gateSideways() {
        show("en") { GateScreen(ScanAnswer.Refused("old_version", "Bilal Raza"), listOf(), camera, {}, {}, {}, {}) }
        picture("gate-side-en")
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

    /** Every scanned child was late, or nobody was scanned: who has no card is absent all the same, and the screen says so. */
    @Test fun afterScanningTheHintSaysWhoIsAbsent() {
        val hint = "Not scanned means absent. Check them, then save."
        val all = marking().rows
        show("en") {
            Mark(marking().copy(rows = all.mapIndexed { i, r -> if (i < 3) r.copy(child = r.child.copy(known = null), choice = LATE) else r.copy(choice = ABSENT, open = true) }))
        }
        compose.onNodeWithText(hint).assertIsDisplayed()
    }

    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    @Test fun markSideways() {
        show("en") { Mark(marking()) }
        for (name in children.take(4)) compose.onNodeWithText(name).assertIsDisplayed()
        for (text in listOf("Everyone is present unless you mark them.", "Scan cards", "Not saved yet", "Save attendance")) compose.onNodeWithText(text).assertIsDisplayed()
        picture("attendance-side-en")
    }

    @Test fun hintAfterSaving() {
        show("en") { Mark(marking().copy(taken = true, touched = false, save = SaveState.OnServer(at))) }
        compose.onNodeWithText("Attendance is taken. You can still change a mark.").assertIsDisplayed()
    }

    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    @Test fun markSidewaysUrdu() {
        show("ur") { Mark(marking()) }
        for (i in 0..3) compose.onAllNodesWithText(listOf("حاضر", "غیر حاضر", "دیر", "چھٹی")[i]).onLast().assertIsDisplayed()
        picture("attendance-side-ur")
    }

    @Config(qualifiers = "w640dp-h360dp-land-xhdpi", fontScale = 1.3f)
    @Test fun markSidewaysSmallUrdu() {
        show("ur") { Mark(marking()) }
        compose.onNodeWithText("حاضری محفوظ کریں").assertIsDisplayed()
        picture("attendance-side-small-ur")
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

    // ---- attendance reports
    private val reportDay = LocalDate.of(2026, 12, 21)
    private fun rooms() = (0 until 9).map { i -> SectionDayStatus("$i", "Class ${i / 2 + 1}", if (i % 2 == 0) "A" else "B", i !in listOf(4, 7), if (i in listOf(4, 7)) null else StatusCounts(26 + i % 5, i % 4, i % 3, i % 2)) }
    private fun monthly(): MonthlyReport {
        val dates = (1..21).map { LocalDate.of(2026, 12, it) }.filter { it.dayOfWeek != DayOfWeek.SUNDAY }.map { "$it" }
        return MonthlyReport("0", "2026-12", dates.size, dates, children.mapIndexed { i, n ->
            val marks = dates.indices.map { d -> if (i == 6 && d < 5) null else when ((i * 7 + d * 3) % 23) { 0 -> ABSENT; 5 -> LATE; 11 -> LEAVE; else -> PRESENT } }
            fun count(s: AttendanceStatus) = marks.count { it == s }
            MonthlyReportRow("$i", n, i + 1, count(PRESENT), count(ABSENT), count(LATE), count(LEAVE), marks.count { it == null }, marks, "${95 - i}.45")
        })
    }
    private fun studentReport(from: Int): StudentAttendanceReport {
        val entries = (from..12).flatMap { m -> (1..(if (m == 12) 21 else 28)).map { LocalDate.of(2026, m, it) } }.filter { it.dayOfWeek != DayOfWeek.SUNDAY }.map { d ->
            val s = when (d.dayOfMonth) { 4 -> ABSENT; 9 -> LATE; 15, 16 -> LEAVE; else -> PRESENT }
            AttendanceEntry("$d", "e", "3", "Fatima Noor", 3, "$d", s, AttendanceSource.QR, "${d}T03:00:00Z", "u", null, null, false, null, null)
        }
        fun count(s: AttendanceStatus) = entries.count { it.status == s }
        return StudentAttendanceReport("3", "2026-$from-01", "2026-12-21", entries.size, count(PRESENT), count(ABSENT), count(LATE), count(LEAVE), "93.75", entries)
    }
    private fun reports(kind: ReportKind) = ReportsState(kind, today = reportDay, sections = rooms(), section = rooms()[0], loading = false)

    @Composable
    private fun Reports(state: ReportsState, log: MutableList<Any?> = mutableListOf()) =
        ReportsScreen(state, ReportsActions(log::add, log::add, log::add, { log += "session" }, log::add, log::add, log::add, log::add, log::add) { log += "retry" }) {}

    @Test fun reportOfTheDay() {
        val opened = tapped { Reports(reports(ReportKind.DAY).copy(day = AttendanceDayStatus("2026-12-21", false, rooms())), it) }
        compose.onNodeWithText("2 classes are not marked yet: ${sectionLabel("Class 3", "A")}, ${sectionLabel("Class 4", "B")}").assertIsDisplayed()
        picture("report-day-en")
        tap(sectionLabel("Class 1", "B"))
        compose.onNodeWithContentDescription("Day before").performClick()
        compose.onNodeWithContentDescription("Next day").assertIsNotEnabled()
        assertEquals(listOf(rooms()[1], reportDay.minusDays(1)), opened)
    }

    @Test fun reportOfTheDayUrdu() {
        show("ur") { Reports(reports(ReportKind.DAY).copy(day = AttendanceDayStatus("2026-12-21", false, rooms()))) }
        picture("report-day-ur")
    }

    @Test fun whoWasAbsent() {
        fun entry(n: String, s: AttendanceStatus) = AttendanceEntry(n, "e", n, n, 1, "2026-12-21", s, AttendanceSource.MANUAL, at, "u", null, null, false, null, null)
        val names = DailyReport("1", "2026-12-21", true, DailyReportCounts(27, 1, 1, 1, 1), listOf(entry("Bilal Raza", ABSENT), entry("Hamza Ali", LATE), entry("Sana Malik", LEAVE), entry("Ali Hassan", PRESENT)))
        show("en") { Reports(reports(ReportKind.DAY).copy(day = AttendanceDayStatus("2026-12-21", false, rooms()), opened = rooms()[1], names = names)) }
        compose.onNodeWithText("Bilal Raza").assertIsDisplayed()
        compose.onNodeWithText("Ali Hassan").assertDoesNotExist()
        compose.onNodeWithText("1 student has no entry for this day.").assertIsDisplayed()
        screen("report-names-en")
    }

    @Test fun reportOfTheMonth() {
        val log = tapped { Reports(reports(ReportKind.MONTH).copy(month = monthly()), it) }
        picture("report-month-en")
        compose.onNodeWithContentDescription("Bilal Raza, 94%", substring = true).performClick()
        tap("Save as an Excel table")
        assertEquals(listOf(Pupil("1", "Bilal Raza"), "Class 1 A 2026-12.csv"), log)
    }

    @Test fun reportOfTheMonthUrdu() {
        show("ur") { Reports(reports(ReportKind.MONTH).copy(month = monthly())) }
        picture("report-month-ur")
    }

    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    @Test fun reportOfTheMonthSideways() {
        show("en") { Reports(reports(ReportKind.MONTH).copy(month = monthly())) }
        compose.onNodeWithContentDescription("Ayesha Khan", substring = true).assertIsDisplayed()
        picture("report-month-side-en")
    }

    @Test fun reportOfAStudent() {
        val log = tapped { Reports(reports(ReportKind.STUDENT).copy(pupil = Pupil("3", "Fatima Noor"), student = studentReport(12)), it) }
        compose.onNodeWithText("94%", substring = true).assertIsDisplayed()
        compose.onNodeWithContentDescription("Fri 4 Dec Absent").assertIsDisplayed()
        picture("report-student-en")
        tap("See the whole school year")
        assertEquals(listOf<Any?>("session"), log)
    }

    @Test fun reportOfAStudentUrdu() {
        show("ur") { Reports(reports(ReportKind.STUDENT).copy(pupil = Pupil("3", "Fatima Noor"), student = studentReport(12))) }
        picture("report-student-ur")
    }

    @Test fun reportOfAStudentWholeSession() {
        val log = tapped { Reports(reports(ReportKind.STUDENT).copy(pupil = Pupil("3", "Fatima Noor"), student = studentReport(9), wholeSession = true), it) }
        picture("report-session-en")
        tap("November 2026")
        assertEquals(listOf<Any?>(java.time.YearMonth.of(2026, 11)), log)
    }

    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun reportOfAStudentSmallUrdu() {
        show("ur") { Reports(reports(ReportKind.STUDENT).copy(pupil = Pupil("3", "Fatima Noor"), student = studentReport(12))) }
        picture("report-student-small-ur")
    }

    @Test fun chooseAStudent() {
        show("en") { Reports(reports(ReportKind.STUDENT).copy(choosing = true, pupils = children.mapIndexed { i, n -> Pupil("$i", n) })) }
        screen("report-choose-en")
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

    private val everything by lazy {
        fun correction(n: Int, problem: String?) = Correction("u", "c$n", "$n", "5a", "2026-12-21", n, names[n], LATE, PRESENT, "Came at 9", "2026-12-21T05:00:00Z", problem = problem)
        fun line(text: String) = """{"subject_id":"m","homework":"$text"}"""
        WaitingUiState(
            corrections = listOf(correction(1, null), correction(2, "changed")),
            marks = listOf(change(names[3], "42"), change(names[4], "18", theirs = "15", by = "Ms. Nadia"), change(names[5], "44", problem = "locked")),
            homework = listOf(
                DiaryChange("u", "5a", "2026-12-21", "m", "Mathematics", "5-A", line("Exercise 4.2"), null, "h1", "2026-12-21T05:00:00Z"),
                DiaryChange("u", "5a", "2026-12-21", "e", "English", "5-A", line("Learn page 12"), null, "h2", "2026-12-21T05:00:00Z", ChangeState.DIFFERS, problem = "stale", theirs = line("Learn page 14")),
            ),
        )
    }

    @Test fun waitingOfEveryKind() {
        val log = mutableListOf<String>()
        show("en") { WaitingScreen(everything, { _, _ -> }, {}, {}, WaitingActions({ log += "correction" }, { log += "drop mark" }, { log += "use mark" }, { log += "drop homework" }, { log += "use homework" })) }
        picture("waiting-all-en")
        compose.onNodeWithText("Use mine").performClick()
        assertEquals(listOf("use homework"), log)
    }

    @Test fun waitingOfEveryKindUrdu() { show("ur") { WaitingScreen(everything, { _, _ -> }, {}, {}) }; picture("waiting-all-ur") }

    // A month without internet

    @Test fun locked() {
        var tried = 0
        show("en") { LockedScreen(false, 3) { tried++ } }
        picture("locked-en")
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, tried)
    }

    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun lockedUrdu() { show("ur") { LockedScreen(false, 3) {} }; picture("locked-ur") }

    @Test fun locksAfterThirtyDays() {
        val now = Instant.parse("2026-12-25T00:00:00Z")
        assertFalse(isLocked(now.minus(Duration.ofDays(30)), now))
        assertTrue(isLocked(now.minus(Duration.ofDays(30)).minusSeconds(1), now))
        assertFalse(isLocked(null, now)) // updated from an app that did not count
    }

    private fun waiting(language: String): List<AttendanceStatus> {
        fun row(n: Int, name: String, status: AttendanceStatus, problem: String? = null) = WaitingEntry("$n", "u", "$n", "2026-12-21", "5A", status, "2026-12-21T03:1$n:00Z", n, name, problem)
        val kept = AttendanceEntry("e", "n", "2", "Bilal Raza", 2, "2026-12-19", PRESENT, AttendanceSource.QR, "2026-12-19T03:01:00Z", "x", "Ms. Nadia", null, false, null, null)
        val settled = mutableListOf<AttendanceStatus>()
        show(language) {
            WaitingScreen(
                WaitingUiState(listOf(row(4, "Hamza Ali", LATE), row(9, "Danish Raza", ABSENT)), listOf(row(6, "Usman Tariq", LEAVE, "not_enrolled")), twice = listOf(AttendanceConflict("c", "2", "Bilal Raza", "2026-12-19", kept, LATE, AttendanceSource.MANUAL, "2026-12-19T03:09:00Z", false))),
                { _, s -> settled += s }, {}, {},
            )
        }
        return settled
    }

    // School setup

    private val year = Session("y", "2026-27", "2026-04-01", "2027-03-31", true)
    private val classFour = SchoolClass("4", "y", "Class 4", 1)
    private val classFive = SchoolClass("5", "y", "Class 5", 2)
    private fun section(c: SchoolClass, name: String) = Section(c.id + name, c.id, c.name, name, 24)
    private val subjects = listOf("English", "Urdu", "Mathematics", "Science").mapIndexed { i, n -> Subject("s$i", n, i) }
    private val sara = StaffUser("t", "Sara Ahmed", "sara@alnoor.example", null, StaffUserRole.TEACHER, Language.EN, true, "2026-04-01T04:00:00Z", false, true, true)
    private fun given(section: String, subject: String?) = TeacherAssignment(section, "t", "Sara Ahmed", section, section, subject?.let { "m" }, subject)
    private val teacher = TeacherData(sara, listOf(given("Class 5 A", null), given("Class 4 B", "Mathematics")), listOf(section(classFour, "A"), section(classFour, "B"), section(classFive, "A")), mapOf("4" to listOf(ClassSubject("cs", "4", "m", "Mathematics", 1))))
    private val overview = Overview(School("s", "Al-Noor Public School", Language.EN, true, "GHS", true, 4, null, "08:30", 40, "2026-04-01T04:00:00Z"), year, AttendanceSettings("08:30", listOf(0)), "GHS-2026-0042")

    /** Draws a screen in English and hands back what was tapped. */
    private fun tapped(content: @Composable (MutableList<Any?>) -> Unit): List<Any?> = mutableListOf<Any?>().also { log -> show("en") { content(log) } }
    private fun tap(text: String) = compose.onAllNodesWithText(text).onLast().performClick()

    @Test fun settingsHome() {
        val opened = tapped { log -> SettingsScreen(PageState(overview), me(Role.ADMIN), log::add, {}, {}, { log += "out" }, {}) }
        picture("settings-en")
        for (moved in listOf("Subjects", "Teachers", "Classes and sections")) compose.onNodeWithText(moved).assertDoesNotExist() // they open from Home
        tap("School years")
        compose.onNodeWithText("Sign out").performScrollTo().performClick()
        assertEquals(listOf(Route.SettingsSessions, "out"), opened)
    }

    @Test fun settingsHomeUrdu() {
        show("ur") { SettingsScreen(PageState(overview), me(Role.ADMIN), {}, {}, {}, {}, {}) }
        picture("settings-ur")
    }

    /** Without internet there is still a way out. */
    @Test fun settingsHomeOffline() {
        val log = tapped { log -> SettingsScreen(PageState(loading = false, failure = UiR.string.ui_offline), me(Role.ADMIN), {}, {}, {}, { log += "out" }, {}) }
        compose.onNodeWithText("Sign out").performScrollTo().performClick()
        assertEquals(listOf<Any?>("out"), log)
    }

    @Test fun schoolYears() {
        val log = tapped { log -> SessionsScreen(PageState(listOf(year, Session("o", "2025-26", "2025-04-01", "2026-03-31", false))), SessionActions({ id, a, b, _ -> log.add(listOf(id, "$a", "$b")) }, { id, _ -> log += id }, { _, _ -> }, {}), {}, {}, LocalDate.of(2026, 12, 21)) }
        picture("setup-years-en")
        tap("Make current")
        screen("setup-years-switch-en")
        tap("Make current")
        compose.onNodeWithText("Cancel").performClick()
        tap("Add a school year")
        compose.onNodeWithText("New school year 2027-28").assertIsDisplayed()
        screen("setup-years-new-en")
        tap("Add a school year")
        assertEquals(listOf<Any?>("o", listOf(null, "2027-04-01", "2028-03-31")), log)
    }

    private fun classes(log: MutableList<Any?>) = ClassActions({ n, _ -> log += n }, { _, n, _ -> log += n }, { id, _ -> log += id }, { id, n, _ -> log += id + n }, { _, n, _ -> log += n }, { id, _ -> log += id }, {})
    private val classList = ClassList(year, listOf(classFour to listOf(section(classFour, "A"), section(classFour, "B")), classFive to listOf(section(classFive, "A"))))

    @Test fun classesAndSections() {
        val log = tapped { log -> ClassesScreen(PageState(classList), classes(log), {}, { log += "subjects" }, {}, {}) }
        picture("setup-classes-en")
        tap("Subjects of each class")
        compose.onNodeWithContentDescription("Add a section to Class 4").performClick()
        compose.onNode(hasText("Section name") and hasSetTextAction()).performTextReplacement(" ")
        compose.onNodeWithText("Save").performClick()
        compose.onNodeWithText("Enter a name.").assertExists()
        assertEquals(listOf<Any?>("subjects"), log)
        compose.onNode(hasText("Section name") and hasSetTextAction()).performTextReplacement("C")
        compose.onNodeWithText("Enter a name.").assertDoesNotExist()
        screen("setup-section-en")
        compose.onNodeWithText("Save").performClick()
        compose.onNodeWithText("Cancel").performClick()
        tap("Class 5")
        tap("Delete this class")
        assertEquals(listOf<Any?>("subjects", "4C"), log) // it asks first
        compose.onNodeWithText("Delete Class 5?").assertIsDisplayed()
        screen("setup-class-delete-en")
        tap("Delete this class")
        assertEquals(listOf<Any?>("subjects", "4C", "5"), log)
    }

    @Test fun aClassNeedsAName() {
        val log = tapped { log -> ClassesScreen(PageState(classList), classes(log), {}, {}, {}, {}) }
        tap("Add a class")
        tap("Save")
        compose.onNodeWithText("Enter a name.").assertExists()
        screen("setup-class-wrong-en")
        assertEquals(emptyList<Any?>(), log)
        compose.onNode(hasText("Class name") and hasSetTextAction()).performTextInput("Class 9")
        tap("Save")
        assertEquals(listOf<Any?>("Class 9"), log)
    }

    @Test fun theSchoolNeedsAName() {
        val log = tapped { log -> SchoolScreen(PageState(overview.school!!), { n, _, _ -> log += n }, {}, {}) }
        compose.onNodeWithText("Save").assertIsNotEnabled() // nothing was changed
        val field = compose.onNode(hasText("School name") and hasSetTextAction())
        field.performTextReplacement("")
        tap("Save")
        compose.onNodeWithText("Enter a name.").assertExists()
        picture("settings-school-wrong-en")
        assertEquals(emptyList<Any?>(), log)
        field.performTextReplacement("Orbit School")
        tap("Save")
        assertEquals(listOf<Any?>("Orbit School"), log)
    }

    @Test fun classesUrdu() {
        show("ur") { ClassesScreen(PageState(classList), classes(mutableListOf()), {}, {}, {}, {}) }
        picture("setup-classes-ur")
    }

    @Test fun classesNeedASchoolYear() {
        val log = tapped { log -> ClassesScreen(PageState(ClassList(null)), classes(mutableListOf()), { log += "years" }, {}, {}, {}) }
        tap("Add a school year")
        assertEquals(listOf<Any?>("years"), log)
    }

    @Test fun subjectsOfAClass() {
        val studied = mapOf("4" to subjects.take(2).map { ClassSubject("c" + it.id, "4", it.id, it.name, 1) })
        val log = tapped { log -> SubjectsScreen(PageState(SubjectList(listOf(classFour, classFive), subjects, studied)), { _, _ -> }, { id, ticked, _ -> log += id to ticked }, {}, {}, { log += "back" }, {}) }
        compose.onNodeWithText("Saved").assertIsNotEnabled()
        tap("Science")
        picture("setup-subjects-en")
        compose.onNodeWithText("Save subjects").performClick()
        tap("Urdu")
        compose.onNodeWithText("Save subjects").performClick() // asks first, because marks may be lost from the results
        assertEquals(1, log.size)
        screen("setup-subjects-remove-en")
        compose.onNodeWithText("Remove").performClick()
        compose.onNodeWithText("Cancel").performClick()
        compose.onNodeWithContentDescription("Back").performClick()
        tap("Leave without saving")
        assertEquals(listOf("4" to setOf("s0", "s1", "s3"), "4" to setOf("s0", "s3"), "back"), log)
    }

    @Test fun teachers() {
        val log = tapped { log -> TeachersScreen(PageState(listOf(TeacherRow(sara, teacher.given), TeacherRow(sara.copy(id = "n", name = "Bilal Khan"), emptyList()))), log::add, {}, {}) }
        compose.onNodeWithText("Not given a class yet").assertIsDisplayed()
        picture("setup-teachers-en")
        tap("Bilal Khan")
        assertEquals(listOf<Any?>("n"), log)
    }

    private fun teacherActions(log: MutableList<Any?>) = TeacherActions({ n, e, p, s -> log.add(listOf(n, e, p, s)) }, log::add, log::add, { on, _ -> log += "sign-in $on" }, { p, _ -> log += p }, { s, m, _ -> log += "$s $m" }, { id, _ -> log += id }, {})

    @Test fun oneTeacher() {
        val log = tapped { log -> TeacherScreen(PageState(teacher), teacherActions(log), {}, {}) }
        picture("setup-teacher-en")
        for (what in listOf("Results", "Daily diary", "Notices")) compose.onNodeWithText(what).performScrollTo().performClick()
        screen("setup-teacher-send-en")
        compose.onNodeWithText("Give another class").performScrollTo().performClick()
        compose.onNodeWithText(sectionLabel("Class 4", "A")).performClick()
        tap("Mathematics")
        screen("setup-teacher-give-en")
        compose.onNodeWithText("Give ${sectionLabel("Class 4", "A")}").performClick()
        compose.onNodeWithText("Cancel").performClick()
        compose.onNodeWithText("Stop signing in").performScrollTo().performClick()
        assertEquals(4, log.size)
        tap("Stop signing in")
        // Sara may send the diary and notices; every tap changes only its own switch.
        assertEquals(listOf<Any?>(MaySend(true, true, true), MaySend(false, false, true), MaySend(false, true, false), "4A m", "sign-in false"), log)
    }

    @Test fun oneTeacherUrdu() {
        show("ur") { TeacherScreen(PageState(teacher), teacherActions(mutableListOf()), {}, {}) }
        picture("setup-teacher-ur")
    }

    @Test fun newTeacher() {
        val log = tapped { log -> TeacherScreen(PageState(TeacherData(null)), teacherActions(log), {}, {}) }
        fun type(label: String, text: String) = compose.onNode(hasText(label) and hasSetTextAction()).performTextInput(text)
        // Nothing is red before the first tap, and a tap says what is missing.
        compose.onNodeWithText("Enter the teacher's name.").assertDoesNotExist()
        compose.onNodeWithText("Add teacher").performClick()
        for (needed in listOf("Enter the teacher's name.", "Enter the teacher's email.", "Enter a password of at least 10 characters.")) compose.onNodeWithText(needed).assertExists()
        type("Teacher's name", "Bilal Khan")
        type("Email for signing in", "bilal@alnoor")
        type("Password", "too-short")
        compose.onNodeWithText("Enter the teacher's name.").assertDoesNotExist()
        compose.onNodeWithText("Too short. Use at least 10 characters. This has 9.").assertExists()
        compose.onNodeWithText("This email is not complete. For example name@school.com.").assertExists()
        compose.onNodeWithText("Notices").performScrollTo()
        compose.onNodeWithText("Add teacher").performClick()
        compose.onNodeWithText("Email for signing in").assertIsDisplayed() // back to the first field in red
        picture("setup-teacher-new-wrong-en")
        assertEquals(emptyList<Any?>(), log)
        type("Email for signing in", ".example")
        type("Password", "-no-more")
        compose.onNodeWithText("Some fields need a look. They are marked in red.").assertDoesNotExist()
        compose.onNodeWithText("Results").performScrollTo().performClick()
        compose.onNodeWithText("Notices").performScrollTo().performClick()
        picture("setup-teacher-new-en")
        compose.onNodeWithText("Add teacher").performClick()
        assertEquals(listOf<Any?>(listOf("Bilal Khan", "bilal@alnoor.example", "too-short-no-more", MaySend(results = true, notices = true))), log)
    }

    /** Until WhatsApp is connected, what sends to parents is there but grey, and a tap does nothing. */
    @Test fun homeSendingOff() {
        val opened = mutableListOf<String>()
        show("en") { Home(me(Role.ADMIN, sendingOn = false), day(14, 3), opened::add, work = HomeSummary("2026-12-21", emptyList(), emptyList(), school)) }
        compose.onNodeWithText("Send result cards").performScrollTo().performClick()
        compose.onNodeWithText("Send a notice").performScrollTo().performClick()
        assertEquals(emptyList<String>(), opened)
        compose.onAllNodesWithText("Coming soon").assertCountEquals(2)
        compose.onNodeWithText("Written by Sara Ahmed").assertDoesNotExist() // a notice that cannot go out yet does not wait for the admin
        picture("sending-off-home-en")
    }

    @Test fun homeSendingOffUrdu() {
        show("ur") { Home(me(Role.ADMIN, sendingOn = false), day(14, 3), work = HomeSummary("2026-12-21", emptyList(), emptyList(), school)) }
        compose.onNodeWithText("نوٹس بھیجیں").performScrollTo()
        picture("sending-off-home-ur")
    }

    @Test fun teacherHomeSendingOff() {
        val opened = mutableListOf<String>()
        show("en") { Home(me(Role.TEACHER, listOf("results.send_scoped", "diary.send_scoped"), sendingOn = false), day(2), opened::add) }
        for (what in listOf("Send result cards", "Send today’s homework", "Write a notice")) compose.onNodeWithText(what).performScrollTo().performClick()
        assertEquals(emptyList<String>(), opened)
        picture("sending-off-home-teacher-en")
    }

    @Test fun newTeacherSendingOff() {
        show("en") { TeacherScreen(PageState(TeacherData(null)), teacherActions(mutableListOf()), {}, {}, sendingOn = false) }
        compose.onNodeWithText("Notices").performScrollTo()
        for (what in listOf("Results", "Daily diary", "Notices")) compose.onNodeWithText(what).assertIsNotEnabled()
        picture("sending-off-teacher-en")
    }

    @Test fun newTeacherSendingOffUrdu() {
        show("ur") { TeacherScreen(PageState(TeacherData(null)), teacherActions(mutableListOf()), {}, {}, sendingOn = false) }
        compose.onNodeWithText("نوٹس").performScrollTo()
        picture("sending-off-teacher-ur")
    }

    @Test fun newTeacherWrongUrdu() {
        show("ur") { TeacherScreen(PageState(TeacherData(null)), teacherActions(mutableListOf()), {}, {}) }
        compose.onNode(hasText("پاس ورڈ") and hasSetTextAction()).performTextInput("Jiya1234")
        tap("استاد شامل کریں")
        picture("setup-teacher-new-wrong-ur")
    }

    @Test fun newPasswordForATeacher() {
        val log = tapped { log -> TeacherScreen(PageState(teacher), teacherActions(log), {}, {}) }
        compose.onNodeWithText("Set a new password").performScrollTo().performClick()
        compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput("Jiya1234")
        tap("Save")
        compose.onNodeWithText("Too short. Use at least 10 characters. This has 8.").assertExists()
        screen("setup-teacher-password-short-en")
        assertEquals(emptyList<Any?>(), log)
        compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput("56")
        tap("Save")
        assertEquals(listOf<Any?>("Jiya123456"), log)
    }

    @Test fun attendanceTimes() {
        val log = tapped { log -> AttendanceTimesScreen(PageState(overview.attendance), { t, off, _ -> log += t to off.sorted() }, {}, {}) }
        compose.onNodeWithText("Save").assertIsNotEnabled()
        tap("Fri")
        picture("setup-times-en")
        compose.onNodeWithText("Change").performClick()
        screen("setup-times-pick-en")
        compose.onNodeWithText("OK").performClick()
        compose.onNodeWithText("Save").performClick()
        assertEquals(listOf<Any?>("08:30" to listOf(0, 5)), log)
    }

    @Test fun admissionNumbers() {
        val saved = AdmissionNumbering("GHS", true, 4)
        val log = tapped { log -> NumberingScreen(PageState(Numbering(saved, AdmissionNumberPreview("GHS-2026-0042", 2026, emptyList(), 42))), { n, _ -> log += n }, {}, {}) }
        compose.onNodeWithText("The next student gets").assertIsDisplayed()
        tap("5")
        compose.onNodeWithText("\u2066GHS-2026-00042\u2069").assertIsDisplayed()
        picture("setup-numbers-en")
        compose.onNodeWithText("Save").performClick()
        assertEquals(listOf<Any?>(AdmissionNumbering("GHS", true, 5)), log)
    }

    private fun log(): AuditUiState {
        fun entry(n: Int, action: String, name: String?, reason: String? = null, day: String = "2026-12-21") =
            AuditLog("$n", "s", "u", if (n == 4) null else "Nadia Hussain", action, "x", null, null, name?.let { JsonObject(mapOf("name" to JsonPrimitive(it))) }, reason, null, "${day}T05:1$n:00Z")
        return AuditUiState(
            listOf("u" to "Nadia Hussain", "t" to "Sara Ahmed"), more = true, loading = false,
            entries = listOf(entry(1, "attendance.correct", null, "Came at nine"), entry(2, "class.create", "Class 5"), entry(3, "results.send", null, day = "2026-12-20"), entry(4, "something.new", null, day = "2026-12-20")),
        )
    }

    @Test fun activityLog() {
        val chosen = tapped { l -> AuditScreen(log(), l::add, { l += "more" }, {}, LocalDate.of(2026, 12, 21)) }
        compose.onNodeWithText("Changed something").assertIsDisplayed()
        picture("setup-log-en")
        compose.onNodeWithText("Show more").performClick()
        tap("Last 7 days")
        tap("All time")
        assertEquals(listOf("more", AuditFilter(period = AuditWhen.ALL)), chosen)
    }

    @Test fun activityLogUrdu() {
        show("ur") { AuditScreen(log(), {}, {}, {}, LocalDate.of(2026, 12, 21)) }
        picture("setup-log-ur")
    }

    // Students

    private val names = listOf("Ayesha Khan", "Bilal Raza", "Fatima Noor", "Hamza Ali", "Zainab Ali", "Usman Tariq", "Sana Malik", "Ali Hassan")
    private val room = section(classFive, "A")
    private fun summary(n: Int, agreed: Boolean = true) = StudentSummary("s$n", "2026-%04d".format(100 + n), names[n - 1], "Imran ${names[(n + 2) % 8].substringAfter(" ")}", "Class 5", "A", "5A", n, agreed, "+92 *** ***$n")
    private val fiveA = StudentsState(teacher.sections, room, "", (1..8).map { summary(it, it != 3 && it != 7) }, 8, loading = false)
    private fun actions(log: MutableList<Any?>) = StudentsActions(log::add, { log.add(it) }, { log += "more" }, log::add, { log += "add" }, { log += "again" }, { log += "excel" })

    @Test fun studentsOfAClass() {
        val log = tapped { log -> StudentsScreen(fiveA, true, actions(log)) {} }
        compose.onNodeWithText("${sectionLabel("Class 5", "A")}, 8 students").assertIsDisplayed()
        picture("students-en")
        compose.onNodeWithText("2 parents can't get messages").performClick()
        compose.onNodeWithText("Ayesha Khan").assertDoesNotExist()
        compose.onNodeWithText("Fatima Noor").performClick()
        compose.onNodeWithText("Show all").performClick()
        compose.onNodeWithText("Ayesha Khan").assertIsDisplayed()
        compose.onNodeWithContentDescription("Class: ${sectionLabel("Class 5", "A")}").performClick()
        screen("students-class-en")
        compose.onNodeWithText("All classes").performClick()
        compose.onNodeWithText("Add students").performClick()
        screen("students-add-en")
        compose.onNodeWithText("Add one student").performClick()
        compose.onNodeWithText("Add students").performClick()
        compose.onNodeWithText("Add many students at once").performClick()
        assertEquals(listOf("s3", null, "add", "excel"), log)
    }

    private fun allClasses() = fiveA.copy(section = null, total = 41, opened = 2, rows = (1..3).map { summary(it).copy(id = "a$it", className = "Class 4", sectionId = "4A") } + (4..8).map { summary(it, it != 6) })

    /** By default all classes stand one after the other, and the next ones come while scrolling. */
    @Test fun studentsOfAllClasses() {
        val log = tapped { log -> WithTabs(NavRole.ADMIN, Route.StudentList) { StudentsScreen(allClasses(), true, actions(log)) {} } }
        picture("students-all-en")
        for (text in listOf("41 students", sectionLabel("Class 4", "A"), "3 students", "All classes", "Father: Imran Ali")) compose.onAllNodesWithText(text)[0].assertExists()
        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(10)
        compose.waitForIdle()
        assertEquals(listOf<Any?>("more"), log.distinct())
    }

    @Test fun studentsOfAllClassesUrdu() { show("ur") { WithTabs(NavRole.ADMIN, Route.StudentList) { StudentsScreen(allClasses(), true, actions(mutableListOf())) {} } }; picture("students-all-ur") }

    @Test fun parentsWhoGetNoMessages() {
        show("en") { StudentsScreen(fiveA.copy(section = null, unreachable = true, total = 2, rows = listOf(summary(3, false), summary(7).copy(whatsappNumberMasked = ""))), true, actions(mutableListOf())) {} }
        picture("students-unreachable-en")
        compose.onNodeWithText("No WhatsApp number").assertIsDisplayed()
        compose.onNodeWithText("Add students").assertDoesNotExist()
    }

    @Test fun studentsUrdu() {
        show("ur") { StudentsScreen(fiveA, true, actions(mutableListOf())) {} }
        picture("students-ur")
    }

    @Test fun studentsForATeacherAndNoMatch() {
        val log = tapped { log -> StudentsScreen(fiveA.copy(query = "xyz"), false, actions(log)) {} }
        compose.onNodeWithText("Add students").assertDoesNotExist()
        compose.onNodeWithText("Search all classes").performClick()
        assertEquals(listOf<Any?>(null), log)
    }

    private val ayesha = Student(
        "s1", "2026-0101", "Ayesha Khan", Gender.F, "2015-04-12", Enrollment("e", "y", "5", "Class 5", "5A", "A", 1), "Imran Khan", "Sana Imran", "Gulgasht Colony, Multan",
        "+923001234567", "+92 *** ***4567", true, false, Language.UR, 1, "*****-*****67-1", "f", "2026-04-06T05:00:00Z", "2026-04-06T05:00:00Z", "2026-04-06T05:00:00Z", monthlyFee = 3500, feeDiscount = 500,
    )

    @Composable
    private fun Page(student: Student, admin: Boolean, log: MutableList<Any?> = mutableListOf()) =
        StudentScreen(PageState(StudentPage(student, if (admin) listOf(summary(4)) else emptyList(), "89.47")), admin, { log += "edit" }, { log += "card" }, log::add, {}, {})

    @Test fun oneStudent() {
        val log = tapped { log -> Page(ayesha, true, log) }
        compose.onNodeWithText("Yes, 6 April 2026").assertIsDisplayed()
        picture("student-en")
        compose.onNodeWithText("Student card").performClick()
        compose.onNodeWithText("Edit student").performClick()
        compose.onNodeWithText("Hamza Ali").performScrollTo()
        compose.onNodeWithText("Rs 3,000", substring = true).assertIsDisplayed()
        picture("student-fee-en")
        compose.onNodeWithText("Hamza Ali").performScrollTo().performClick()
        assertEquals(listOf<Any?>("card", "edit", "s4"), log)
    }

    private fun step(kind: String, state: String = ChangeState.WAITING, problem: String? = null, base: String? = null, theirs: String? = null, body: String? = null) =
        StudentStep("u", "s1", kind, "Ayesha Khan", "Class 5-A", body, base, state = state, problem = problem, theirs = theirs, changeId = "$kind$problem", at = "2026-12-24T05:00:00Z")
    private val clash = step(StudentStep.EDIT, ChangeState.DIFFERS, "stale", """{"address":"Lahore","section_id":"4A","monthly_fee":3500}""", """{"address":"Quetta","section_id":"4B","monthly_fee":3500}""", """{"address":"Multan","section_id":"5A"}""")

    private fun waitingStudent(lang: String) {
        show(lang) { StudentScreen(PageState(StudentPage(ayesha, steps = listOf(clash, step(StudentStep.EDIT)))), true, {}, {}, {}, {}, {}) }
        picture("student-waiting-$lang")
    }
    @Test fun aStudentWithWorkThatWaits() = waitingStudent("en")
    @Test fun aStudentWithWorkThatWaitsUrdu() = waitingStudent("ur")

    @Test fun studentsThatWait() {
        val log = tapped { log -> WaitingScreen(WaitingUiState(students = listOf(clash, step(StudentStep.ADD, ChangeState.REFUSED, "number_taken"), step(StudentStep.CARD), step(StudentStep.REMOVE)), twice = emptyList()), { _, _ -> }, {}, {}, WaitingActions(dropStudent = { log += it.kind }, correctStudent = log::add)) }
        compose.onNodeWithText("Address: the school has \u2068Quetta\u2069, you entered \u2068Multan\u2069.", substring = true).assertIsDisplayed()
        picture("waiting-students-en")
        compose.onNodeWithText("Correct").performClick()
        compose.onNodeWithText("Keep theirs").performClick()
        compose.onNodeWithText("Remove").performClick()
        compose.onNodeWithText("What you entered will be gone", substring = true).assertIsDisplayed()
        tap("Remove")
        assertEquals(listOf<Any?>("s1", "edit", "add"), log)
    }

    private val setupThatWaits by lazy {
        fun step(path: String, name: String, method: String = SetupStep.POST, problem: String? = null, base: String? = null, body: String? = null, theirs: String? = null, state: String = if (problem == null) ChangeState.WAITING else if (theirs == null) ChangeState.REFUSED else ChangeState.DIFFERS) =
            SetupStep(userId = "u", changeId = path + name, method = method, path = path, itemId = if (path.startsWith("settings")) path else "i", name = name, body = body, base = base, extra = null, at = "2026-12-24T05:00:00Z", state = state, problem = problem, theirs = theirs)
        WaitingUiState(setup = listOf(
            step("classes", "Class 6"), step("teachers", "Nida Aslam"), step("subjects/i", "Science", SetupStep.DELETE), step("settings/attendance", "", SetupStep.PUT),
            step("classes", "Class 5", problem = "name_taken"), step("teachers", "Bilal Khan", problem = "email_taken"),
            step("settings/attendance", "", SetupStep.PUT, "stale", """{"late_cutoff":"08:30"}""", """{"late_cutoff":"08:45"}""", """{"late_cutoff":"09:00"}""").copy(changeId = "times"),
            step("settings/attendance", "", SetupStep.PUT, "stale", """{"weekly_off":[0]}""", """{"weekly_off":[5]}""", """{"weekly_off":[0,6]}""").copy(changeId = "days"),
        ), twice = emptyList())
    }
    @Test fun setupThatWaitsEnglish() {
        val log = tapped { log -> WaitingScreen(setupThatWaits, { _, _ -> }, {}, {}, WaitingActions(insistSetup = { log += it.changeId }, dropSetup = { log += "drop ${it.name}" })) }
        picture("waiting-setup-en")
        compose.onAllNodesWithText("Remove").onFirst().performClick()
        compose.onNodeWithText("Removing it also removes", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Cancel").performClick()
        assertEquals(emptyList<Any?>(), log)
        compose.onAllNodesWithText("Remove").onFirst().performClick()
        tap("Remove")
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Weekly holidays", substring = true))
        compose.onNodeWithText("Weekly holidays: the school has \u2068Sunday, Saturday\u2069, you entered \u2068Friday\u2069.").performScrollTo().assertIsDisplayed()
        picture("waiting-setup-days-en")
        compose.onAllNodesWithText("Use mine").onLast().performScrollTo().performClick()
        assertEquals(listOf<Any?>("drop Class 5", "days"), log)
    }
    @Test fun setupThatWaitsUrdu() { show("ur") { WaitingScreen(setupThatWaits, { _, _ -> }, {}, {}) }; picture("waiting-setup-ur") }

    @Test fun oneStudentUrdu() {
        show("ur") { Page(ayesha, true) }
        picture("student-ur")
    }

    /** As the server answers a teacher: no full number, no CNIC. */
    @Test fun oneStudentForATeacher() {
        show("en") { Page(ayesha.copy(whatsappNumber = null, fatherCnicMasked = null, familyId = null, whatsappOptIn = false, optedOutByStop = true), false) }
        compose.onNodeWithText("No, the parent replied STOP").assertIsDisplayed()
        for (text in listOf("Edit student", "Student card", "Father's CNIC", "Monthly fee")) compose.onNodeWithText(text).assertDoesNotExist()
        picture("student-teacher-en")
    }

    private val fiveClasses = listOf(classFour to listOf(section(classFour, "A"), section(classFour, "B")), classFive to listOf(room))
    private fun type(label: String, text: String) = compose.onNode(hasText(label) and hasSetTextAction()).performScrollTo().performTextInput(text)

    @Test fun addAStudent() {
        val saved = tapped { log -> StudentFormScreen(PageState(FormData(null, fiveClasses, Language.UR, "2026-0106", StudentForm(sectionId = "5A", language = Language.UR))), log::add, {}, {}, {}, LocalDate.of(2026, 12, 21)) }
        compose.onNodeWithText("Parent agrees to get messages").performScrollTo().assertIsOff()
        type("Student name", "Hiba Khan")
        compose.onNodeWithText("Save student").performClick()
        compose.onNodeWithText("Some fields need a look. They are marked in red.").assertIsDisplayed()
        compose.onNodeWithText("Girl").performScrollTo().performClick()
        type("Date of birth", "12042015")
        picture("student-add-wrong-en")
        type("Father's name", "Imran Khan")
        type("Father's CNIC", "3520212345671")
        type("Address", "Gulgasht Colony, Multan")
        type("Monthly fee", "3500")
        type("Discount", "500")
        compose.onNodeWithText("To pay each month:", substring = true).assertIsDisplayed()
        picture("student-add-fee-en")
        compose.onNodeWithText("Hiba Khan").performScrollTo()
        compose.onNodeWithText("WhatsApp number").assertIsNotDisplayed()
        compose.onNodeWithText("Save student").performClick() // goes to what is still missing
        compose.onNodeWithText("WhatsApp number").assertIsDisplayed()
        type("WhatsApp number", "03001234567")
        compose.onNodeWithText("Parent agrees to get messages").performScrollTo().performClick()
        picture("student-add-en")
        assertEquals(0, saved.size)
        compose.onNodeWithText("Save student").performClick()
        assertEquals(listOf<Any?>(StudentForm("Hiba Khan", Gender.F, "12042015", "5A", "Imran Khan", "3520212345671", "Gulgasht Colony, Multan", phone = "03001234567", language = Language.UR, agreed = true, fee = "3500", discount = "500")), saved)
    }

    private fun editing(student: Student) = StudentForm(
        student.name, student.gender, "12042015", "5A", student.fatherName, "", student.address, student.admissionNo, "1", student.guardianName!!, "0300 1234567", Language.UR, student.whatsappOptIn, "3500", "500",
    ).let { PageState(FormData(student, fiveClasses, Language.UR, null, it)) }

    @Test fun editAStudentUrdu() {
        show("ur") { StudentFormScreen(editing(ayesha), {}, {}, {}, {}) }
        picture("student-edit-ur")
        compose.onNodeWithText("0300 1234567").performScrollTo()
        picture("student-edit-number-ur")
    }

    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun editAStudentSmallPhoneUrdu() {
        show("ur") { StudentFormScreen(editing(ayesha), {}, {}, {}, {}) }
        picture("student-edit-small-ur")
    }

    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun editAStudentSmallPhone() {
        show("en") { StudentFormScreen(editing(ayesha), {}, {}, {}, {}) }
        picture("student-edit-small-en")
    }

    @Test fun removeAStudentAndStop() {
        val log = tapped { log -> StudentFormScreen(editing(ayesha.copy(whatsappOptIn = false, optedOutByStop = true)), {}, { log += "removed" }, {}, {}) }
        compose.onNodeWithText("Parent agrees to get messages").performScrollTo().assertIsNotEnabled()
        picture("student-edit-stop-en")
        compose.onNodeWithText("Remove this student").performScrollTo().performClick()
        screen("student-remove-en")
        assertEquals(0, log.size) // it asks first
        tap("Remove this student")
        assertEquals(listOf<Any?>("removed"), log)
    }

    @Test fun printedCards() {
        val token = "SMS2.AgEBAQEBAQEBAQEBAQEBAQECAgICAgICAgICAgICAgICAAAAAQ.c2lnbmF0dXJlIG9mIHNpeHR5LWZvdXIgYnl0ZXMsIHdoaWNoIG9ubHkgdGhlIHNlcnZlciBjYW4gbWFrZQ"
        val cards = listOf("Ayesha Khan", "عائشہ خان", "Muhammad Abdul Rehman Siddiqui Khan Bahadur of Multan", "Ali").mapIndexed { i, n -> PrintedCard(n, if (i == 3) null else i + 1, "2026-010$i", token) }
        for (urdu in listOf(false, true)) {
            val sheet = CardSheet("Al-Noor Public School", urdu, "Class 5", "A", cards)
            val picture = android.graphics.Bitmap.createBitmap(794, 1123, android.graphics.Bitmap.Config.ARGB_8888).also { it.eraseColor(android.graphics.Color.WHITE) }
            sheet.draw(android.graphics.Canvas(picture), 0, org.robolectric.RuntimeEnvironment.getApplication())
            assertEquals(1, sheet.pages)
            if (System.getenv("SCREENS") != null) java.io.File("build/screens/cards-printed-${if (urdu) "ur" else "en"}.png").apply { parentFile!!.mkdirs() }.outputStream().use { picture.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test fun qrCard() {
        val log = tapped { log -> CardScreen(PageState(CardData(ayesha, "SMS2.AgEBAQEBAQEBAQEBAQEBAQECAgICAgICAgICAgICAgICAAAAAQ.c2lnbmF0dXJlIG9mIHNpeHR5LWZvdXIgYnl0ZXMsIHdoaWNoIG9ubHkgdGhlIHNlcnZlciBjYW4gbWFrZQ")), "Al-Noor Public School", log::add, { log += "new" }, {}, {}) }
        picture("student-card-en")
        compose.onNodeWithText("Print this card").performClick()
        compose.onNodeWithText("Print all cards of ${sectionLabel("Class 5", "A")}").performClick()
        compose.onNodeWithText("Make a new card").performClick()
        assertEquals(2, log.size) // it asks first
        tap("Make a new card")
        assertEquals(listOf<Any?>(false, true, "new"), log)
    }

    // ------------------------------------------------------------------ exams

    private val exams = listOf("m1" to "English", "m2" to "Urdu", "m3" to "Mathematics", "m4" to "Science")
    private fun open(locked: Boolean = false) = PublicationStatus(if (locked) PublicationStatusStatus.PUBLISHED else PublicationStatusStatus.DRAFT, 1, if (locked) "2026-12-21T06:00:00Z" else null, null, null)
    private fun sheet(max: String? = "50.00") = MarksSheet(
        "5A", 1, false, (1..8).map { MarksSheetStudent("e$it", "s$it", names[it - 1], it) }, exams.map { (id, n) -> MarksSheetSubject(id, n, max) },
        exams.flatMapIndexed { i, (id, _) -> (1..(8 - i * 3).coerceAtLeast(0)).map { MarkEntryView("e$it", id, "40.00", false, null, "2026-12-21T06:00:00Z") } }, 14, 40,
    )
    private fun examsState(locked: Boolean = false, max: String? = "50.00") =
        ExamsState(teacher.sections, room, 1, listOf(TermStatus(1, if (locked) 32 else 15, 32, locked, open(locked)), TermStatus(2, 0, 32, false, open()), TermStatus(3, 0, 32, false, open())), sheet(max))
    private fun examsActions(log: MutableList<Any?>) = ExamsActions(log::add, log::add, log::add, { log += "max" }, { log += "results" }, {})

    @Test fun examsForAnAdmin() {
        val log = tapped { log -> ExamsScreen(examsState(), true, examsActions(log)) {} }
        picture("exams-en")
        compose.onNodeWithText("Mathematics", substring = true).performClick()
        compose.onNodeWithText("Term 2").performClick()
        assertEquals(listOf<Any?>("m3", 2), log)
    }
    @Test fun examsUrdu() { show("ur") { ExamsScreen(examsState(), false, examsActions(mutableListOf())) {} }; picture("exams-ur") }
    @Test fun examsLocked() { show("en") { ExamsScreen(examsState(true), true, examsActions(mutableListOf())) {} }; picture("exams-locked-en") }

    private val marksState = MarksState(
        "Class\u00A05\u00A0A", 1, "Mathematics", "50", 40, lines = names.take(8).mapIndexed { i, n -> MarkLine("e$i", n, i + 1, listOf(Mark("42"), Mark("15"), Mark("0", true), Mark("38.5")).getOrNull(i)) }, current = 4, typed = "4",
    )
    private fun marksActions(log: MutableList<Any?> = mutableListOf()) =
        MarksActions(log::add, log::add, { log += "." }, { log += "del" }, { log += "absent" }, { log += "next" }, { log += "retry" }, { log += "leave" }, { log += "drop" }, { log += "insist" })

    @Test fun enterMarks() {
        val log = tapped { log -> MarksScreen(marksState, marksActions(log)) }
        picture("marks-en")
        compose.onNodeWithText("7").performClick()
        tap("Absent")
        compose.onNodeWithText("Save").performClick()
        compose.onNodeWithContentDescription("Decimal point").performClick()
        compose.onNodeWithContentDescription("Marks for ${names[1]}", substring = true).performClick()
        assertEquals(listOf<Any?>(7, "absent", "next", ".", 1), log)
    }
    @Test fun enterMarksUrdu() { show("ur") { MarksScreen(marksState.copy(typed = "55", note = Note(MarksR.string.marks_most, "50")), marksActions()) }; picture("marks-ur") }
    private fun change(name: String, value: String, theirs: String? = null, by: String? = null, problem: String? = null) =
        MarkChange("u", name, "m", 1, "5a", name, name, 2, "Mathematics", "5-A", value, "", name, "2026-12-21T05:00:00Z", if (theirs != null) ChangeState.DIFFERS else if (problem != null) ChangeState.REFUSED else ChangeState.WAITING, problem = problem, theirs = theirs, theirName = by)
    private val twoMarks = marksState.copy(problems = listOf(change(names[1], "18", theirs = "15", by = "Ms. Nadia")))

    @Test fun enterMarksTwoPeople() {
        val log = tapped { log -> MarksScreen(twoMarks, marksActions(log)) }
        picture("marks-two-en")
        compose.onNodeWithText("Keep", substring = true).performClick()
        compose.onNodeWithText("Use", substring = true).performClick()
        assertEquals(listOf<Any?>("drop", "insist"), log)
    }
    @Test fun enterMarksTwoPeopleUrdu() { show("ur") { MarksScreen(twoMarks, marksActions()) }; picture("marks-two-ur") }
    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun enterMarksSmallPhoneUrdu() { show("ur") { MarksScreen(marksState, marksActions()) }; picture("marks-small-ur"); compose.onNodeWithContentDescription(names[4], substring = true).assertIsDisplayed() }
    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    @Test fun enterMarksSideways() { show("en") { MarksScreen(marksState, marksActions()) }; picture("marks-sideways-en") }
    @Config(qualifiers = "w640dp-h360dp-land-xhdpi", fontScale = 1.3f)
    @Test fun enterMarksSidewaysSmallUrdu() {
        val log = mutableListOf<Any?>()
        show("ur") { MarksScreen(marksState, marksActions(log)) }
        picture("marks-sideways-small-ur")
        val screen = compose.onRoot().getUnclippedBoundsInRoot()
        for (key in listOf("0", "9", "3")) compose.onNodeWithText(key).run {
            val at = getUnclippedBoundsInRoot()
            assertTrue("$key at $at of $screen", at.bottom <= screen.bottom && at.right <= screen.right)
            performClick()
        }
        assertEquals(listOf<Any?>(0, 9, 3), log)
        compose.onNodeWithContentDescription(names[4], substring = true).assertIsDisplayed()
    }
    @Config(qualifiers = "w640dp-h360dp-land-xhdpi", fontScale = 1.3f)
    @Test fun enterMarksSidewaysSmall() { show("en") { MarksScreen(marksState, marksActions()) }; picture("marks-sideways-small-en") }
    @Test fun marksLocked() { show("en") { MarksScreen(marksState.copy(locked = true, current = null, typed = null), marksActions()) }; picture("marks-locked-en") }

    @Test fun marksWithoutInternet() {
        show("en") { MarksScreen(marksState.copy(lines = marksState.lines!!.mapIndexed { i, l -> if (i == 3) l.copy(waiting = true) else l }), marksActions()) }
        picture("marks-offline-en")
        compose.onNodeWithText("1 kept on this phone").assertIsDisplayed()
    }

    private fun result(n: Int, marks: List<String?>, term: Int = 1): StudentResult {
        fun grade(p: Double) = if (p < 40) "F" else if (p < 70) "C" else if (p < 80) "B" else "A"
        val max = if (term == 3) 100 else 50
        val subjects = exams.zip(marks) { (_, name), m -> SubjectResult(name, "$max.00", m, m == "0", m?.let { "%.2f".format(it.toDouble() * 100 / max) }, m?.let { grade(it.toDouble() * 100 / max) }, m?.let { it.toDouble() * 100 / max >= 40 }, null) }
        val total = marks.sumOf { it?.toDouble() ?: 0.0 }
        val percent = total * 100 / (max * 4)
        val full = null !in marks
        val outcome = if (!full) null else if (subjects.all { it.passed == true }) Outcome.PASS else Outcome.FAIL
        val all = if (term != 3) null else exams.zip(marks) { (_, name), m ->
            CumulativeSubject(name, "200.00", m?.let { "%.2f".format(it.toDouble() + 78.5) }, m?.let { "%.2f".format((it.toDouble() + 78.5) / 2) }, m?.let { grade((it.toDouble() + 78.5) / 2) }, m?.let { true }, listOf("50.00", "50.00", "100.00"), if (name == "Urdu") listOf("40.00", "0.00", m) else listOf("40.00", "38.50", m), listOf(false, name == "Urdu", false))
        }
        return StudentResult(
            summary(n), term, "2026-27", open(), subjects, "${max * 4}.00", "%.2f".format(total), if (full) "%.2f".format(percent) else null, outcome, if (full) grade(percent) else null, null,
            all, if (all != null && full) "76.38" else null, if (all != null && full) "B" else null, if (all != null && full) Outcome.PASS else null, full, exams.zip(marks).filter { it.second == null }.map { it.first.second },
        )
    }
    private fun results(term: Int = 1, locked: Boolean = false) = PageState(SectionResult("5A", term, open(locked), locked, listOf(
        result(1, listOf("42.00", "40.50", "45.00", "41.00"), term), result(2, listOf("30.00", "15.00", "33.00", "28.00"), term), result(3, listOf("35.00", "0", "31.00", "38.00"), term),
    ) + if (locked) emptyList() else listOf(result(4, listOf("44.00", null, null, "40.00"), term))))
    private fun resultsActions(log: MutableList<Any?> = mutableListOf(), send: Boolean = true, sendingOn: Boolean = true) =
        ResultsActions(log::add, { log += "pdf" }, { then -> log += "lock"; then() }, { reason, then -> log += reason; then() }, {}, {}, { log += "send" }.takeIf { send }, sendingOn)

    @Test fun classResults() {
        val log = tapped { log -> ResultsScreen(results(), true, resultsActions(log)) {} }
        picture("results-en")
        compose.onNodeWithText("Lock marks").assertIsNotEnabled() // marks are missing
        compose.onNodeWithContentDescription(names[0], substring = true).performClick()
        assertEquals(listOf<Any?>("s1"), log)
    }
    @Test fun classResultsWithWaitingMarks() {
        show("en") { ResultsScreen(results(), true, resultsActions(), 3) {} }
        picture("results-waiting-en")
        compose.onNodeWithText("3 marks here are only on this phone", substring = true).assertIsDisplayed()
    }
    @Test fun classResultsSendingOff() {
        show("en") { ResultsScreen(results(3, true), true, resultsActions(sendingOn = false)) {} }
        compose.onNodeWithText("Send result cards on WhatsApp (coming soon)").assertIsNotEnabled()
        picture("sending-off-results-en")
    }
    @Test fun classResultsUrdu() { show("ur") { ResultsScreen(results(3, true), true, resultsActions()) {} }; picture("results-term3-ur") }
    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    @Test fun classResultsSideways() { show("en") { ResultsScreen(results(3, true), true, resultsActions()) {} }; picture("results-sideways-en") }

    @Test fun classResultsThatWaitToBeLocked() {
        val all = results(1, true).data!!
        show("en") { ResultsScreen(PageState(all.copy(publication = open())), true, resultsActions(), 2, true) {} }
        picture("results-locking-en")
        compose.onNodeWithText("Lock marks").assertIsNotEnabled()
    }

    /** Drawn on the phone when there is no internet. To be compared by eye with the server's pages. */
    @Test fun printedResults() {
        val app = org.robolectric.RuntimeEnvironment.getApplication()
        val bands = listOf(GradeBand("A", "80.00", "100.00", false), GradeBand("B", "70.00", "79.99", false), GradeBand("C", "40.00", "69.99", false), GradeBand("F", "0.00", "39.99", true))
        for (urdu in listOf(false, true)) {
            fun paper(provisional: Boolean) = ResultPaper(if (urdu) "النور پبلک اسکول" else "Al-Noor Public School", urdu, 40, bands, provisional)
            for ((name, pages, wide) in listOf(
                Triple("card", ResultPages.card(paper(true), result(3, listOf("35.00", "0", "31.00", "38.00")), "Imran Khan"), false),
                Triple("card-term3", ResultPages.card(paper(false), result(1, listOf("72.00", "68.00", "81.00", "76.00"), 3), "Imran Khan"), false),
                Triple("class", ResultPages.sheet(paper(true), results(1, true).data!!.students), false),
                Triple("class-term3", ResultPages.sheet(paper(false), results(3, true).data!!.students), true),
            )) {
                val picture = android.graphics.Bitmap.createBitmap(if (wide) 1123 else 794, if (wide) 794 else 1123, android.graphics.Bitmap.Config.ARGB_8888).also { it.eraseColor(android.graphics.Color.WHITE) }
                assertEquals(name, 1, pages.draw(app, android.graphics.Canvas(picture), 0))
                if (System.getenv("SCREENS") != null) java.io.File("build/screens/print-$name-${if (urdu) "ur" else "en"}.png").apply { parentFile!!.mkdirs() }.outputStream().use { picture.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
            }
        }
    }
    @Test fun aLongClassGoesOnToTheNextPage() {
        val many = (0 until 70).map { result(1 + it % 3, listOf("42.00", "40.50", "45.00", "41.00")) }
        val picture = android.graphics.Bitmap.createBitmap(794, 1123, android.graphics.Bitmap.Config.ARGB_8888)
        val pages = ResultPages.sheet(ResultPaper("Al-Noor", false, 40, emptyList(), false), many).draw(org.robolectric.RuntimeEnvironment.getApplication(), android.graphics.Canvas(picture), 1)
        assertTrue("$pages", pages in 2..3)
    }

    private val sendsThatWait by lazy {
        fun step(kind: String, name: String, problem: String? = null) = SendStep("u", kind + name, kind, "$name:1", name, "", "2026-12-24T05:00:00Z", if (problem == null) ChangeState.WAITING else ChangeState.REFUSED, problem)
        WaitingUiState(sends = listOf(
            step(SendStep.REPORTS, "5-A"), step(SendStep.NOTICE, "Winter holidays"), step(SendStep.NOTICE_SEND, "Winter holidays, 5-A"), step(SendStep.DIARY, "5-A, 2026-12-24"),
            step(SendStep.REPORTS, "4-A", "changed"), step(SendStep.LOCK, "4-A", "incomplete"),
        ), twice = emptyList())
    }
    @Test fun sendsThatWaitEnglish() {
        val log = tapped { log -> WaitingScreen(sendsThatWait, { _, _ -> }, {}, {}, WaitingActions(dropSend = { log += it.name }, sendAgain = { log += "again" })) }
        picture("waiting-sends-en")
        compose.onNodeWithText("Only the text. It has not been sent to parents.").assertIsDisplayed()
        compose.onNodeWithText("Try again").performClick()
        assertEquals(listOf<Any?>("again"), log)
    }
    @Test fun sendsThatWaitUrdu() { show("ur") { WaitingScreen(sendsThatWait, { _, _ -> }, {}, {}) }; picture("waiting-sends-ur") }

    @Test fun unlockNeedsAReason() {
        val log = tapped { log -> ResultsScreen(results(locked = true), true, resultsActions(log)) {} }
        compose.onNodeWithText("Send result cards on WhatsApp").performClick()
        compose.onNodeWithText("Unlock marks").performClick()
        tap("Unlock marks")
        compose.onNodeWithText("Write a reason of at least 3 letters.").assertExists()
        screen("results-unlock-wrong-en")
        assertEquals(listOf<Any?>("send"), log)
        compose.onNode(hasText("Reason") and hasSetTextAction()).performTextInput("Wrong mark in Urdu")
        screen("results-unlock-en")
        tap("Unlock marks")
        assertEquals(listOf<Any?>("send", "Wrong mark in Urdu"), log)
    }
    @Test fun classResultsForATeacher() {
        show("en") { ResultsScreen(results(locked = true), false, resultsActions(send = false)) {} }
        for (hidden in listOf("Unlock marks", "Get PDF", "Send result cards on WhatsApp")) compose.onNodeWithText(hidden).assertDoesNotExist()
        picture("results-teacher-en")
    }
    @Test fun aTeacherWhoMaySendResultsCannotUnlockThem() {
        val log = tapped { log -> ResultsScreen(results(locked = true), false, resultsActions(log)) {} }
        for (hidden in listOf("Unlock marks", "Get PDF")) compose.onNodeWithText(hidden).assertDoesNotExist()
        compose.onNodeWithText("Send result cards on WhatsApp").performClick()
        assertEquals(listOf<Any?>("send"), log)
        picture("results-teacher-send-en")
    }

    private fun three() = PageState(listOf(result(1, listOf("42.00", "40.50", "45.00", "41.00")), result(1, listOf("44.00", null, "30.00", "40.00"), 2), result(1, listOf("72.00", "68.00", "81.00", "76.00"), 3)))
    @Test fun oneResult() {
        val log = tapped { log -> StudentResultScreen(three(), 1, true, log::add, {}, {}) }
        picture("result-term1-en")
        compose.onNodeWithText("Term 2").performClick()
        compose.onNodeWithText("Still missing: Urdu").assertIsDisplayed()
        compose.onNodeWithText("See the PDF").assertDoesNotExist()
        compose.onNodeWithText("Term 3").performClick()
        picture("result-term3-en")
        compose.onNodeWithText("See the PDF").performClick()
        assertEquals(listOf<Any?>(3), log)
    }
    @Test fun oneResultUrdu() { show("ur") { StudentResultScreen(three(), 3, false, {}, {}, {}) }; picture("result-term3-ur") }
    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun oneResultSmallPhone() { show("en") { StudentResultScreen(three(), 3, true, {}, {}, {}) }; picture("result-small-en") }

    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.3f)
    @Test fun oneResultSmallPhoneUrdu() {
        show("ur") { StudentResultScreen(three(), 3, false, {}, {}, {}) }
        val name = compose.onAllNodesWithText("Mathematics", substring = true).onFirst()
        name.performScrollTo()
        compose.onNodeWithText("%", useUnmergedTree = true).performScrollTo()
        compose.onNodeWithText("%", useUnmergedTree = true).assertIsDisplayed()
        name.assertIsDisplayed() // the numbers move beside it
        picture("result-small-ur")
    }

    private val maxMarks = MaxMarks("Class 5", exams.mapIndexed { i, (id, n) -> ClassSubject(id, "5", "s$i", n, i) }, exams.flatMap { (id, _) -> listOf(Cell(id, 1) to "50", Cell(id, 2) to "50") }.toMap())
    @Test fun maximumMarks() {
        val saved = tapped { log -> MaxMarksScreen(PageState(maxMarks), null, log::add, {}, {}) }
        compose.onAllNodes(hasSetTextAction())[2].performTextInput("100")
        picture("max-marks-en")
        compose.onNodeWithText("Save total marks").performClick()
        assertEquals(listOf<Any?>(listOf(Cell("m1", 3) to "100")), saved)
    }
    @Test fun maximumMarksUrdu() { show("ur") { MaxMarksScreen(PageState(maxMarks), Cell("m2", 1), {}, {}, {}) }; picture("max-marks-ur") }

    private val bands = listOf("A+" to "90", "A" to "80", "B" to "70", "C" to "60", "D" to "40", "F" to "0").let { l -> l.mapIndexed { i, (g, from) -> GradeBand(g, "$from.00", if (i == 0) "100.00" else "${l[i - 1].second.toInt() - 1}.99", g == "F") } }
    private val grading = PageState(Grading(GradingScheme("g", "s", 40, true, false, bands), listOf(GradingPreset(33, bands), GradingPreset(40, bands))))
    @Test fun passMark() {
        val saved = tapped { log -> GradingScreen(grading, log::add, { log += "limits" }, {}, {}) }
        picture("grading-en")
        compose.onNodeWithText("Change the grade limits").performScrollTo().performClick()
        assertEquals(listOf<Any?>("limits"), saved)
    }
    @Test fun anotherPassMarkAsksBeforeItReplacesOwnLimits() {
        val own = grading.copy(data = grading.data!!.run { copy(scheme = scheme.copy(bands = bands.map { if (it.grade == "A") it.copy(minPct = "75.50") else it })) })
        val saved = tapped { log -> GradingScreen(own, log::add, {}, {}, {}) }
        compose.onNodeWithText("33%", substring = true).performClick()
        compose.onNodeWithText("Save pass mark").performClick()
        screen("grading-replace-en")
        assertEquals(0, saved.size)
        tap("Use the standard limits")
        assertEquals(listOf<Any?>(33), saved)
    }
    @Test fun aGradeAboveAHundredSaysSo() {
        show("en") { GradeLimitsScreen(grading, {}, {}, {}) }
        compose.onAllNodes(hasSetTextAction())[0].performTextReplacement("101")
        compose.onNodeWithText("Save grade limits").performClick()
        compose.onNodeWithText("No grade can start above 100.").assertIsDisplayed()
    }
    @Test fun passMarkUrdu() { show("ur") { GradingScreen(grading, {}, {}, {}, {}) }; picture("grading-ur") }
    @Test fun gradeLimits() { show("ur") { GradeLimitsScreen(grading, {}, {}, {}) }; picture("grade-limits-ur") }

    /** With the panels that lie over the screen. */
    private fun screen(name: String) {
        compose.waitForIdle()
        if (System.getenv("SCREENS") != null) captureScreenRoboImage("build/screens/$name.png", RoborazziOptions(taskType = RoborazziTaskType.Record))
    }
}
