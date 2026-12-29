package com.school.sms.core.ui.nav

/** Roles from ARCHITECTURE.md section 1.1. Plain Kotlin: no Android dependencies. */
enum class Role {
    ADMIN, TEACHER, GATE,

    /** Runs the app for all schools: adds schools and their admins, and sees no students. */
    OWNER,
}

/** Who may open a route. */
enum class Access {
    /** Reachable without a session (splash, login). */
    PUBLIC,

    /** Everybody of a school, including the gate account. */
    ANY_ROLE,

    /** Admin and teacher. Gate is excluded. */
    STAFF,

    /** Admin only. Hidden from teachers; the server refuses them too. */
    ADMIN_ONLY,

    /** The platform owner only, who opens nothing else. */
    OWNER_ONLY;

    fun allows(role: Role): Boolean = when (this) {
        PUBLIC -> true
        ANY_ROLE -> role != Role.OWNER
        STAFF -> role == Role.ADMIN || role == Role.TEACHER
        ADMIN_ONLY -> role == Role.ADMIN
        OWNER_ONLY -> role == Role.OWNER
    }
}

/**
 * Typed route contract for every screen in ARCHITECTURE.md section 7.
 * Feature modules depend on this (via core:ui) instead of on each other.
 * Arguments are declared as `{name}` placeholders in [pattern]; build a concrete path with [path].
 */
sealed class Route(val pattern: String, val title: String, val access: Access) {

    /** Argument names in the order they appear in [pattern]. */
    val args: List<String> = ARG_REGEX.findAll(pattern).map { it.groupValues[1] }.toList()

    /** Substitutes [values] for the placeholders, in order. */
    fun path(vararg values: String): String {
        require(values.size == args.size) { "Route '$pattern' needs ${args.size} argument(s), got ${values.size}" }
        var result = pattern
        args.forEachIndexed { i, name -> result = result.replace("{$name}", values[i]) }
        return result
    }

    // Entry
    data object Splash : Route("splash", "Splash", Access.PUBLIC)
    data object Login : Route("login", "Sign in", Access.PUBLIC)

    // Gate kiosk (also available to admin and teacher)
    data object Scanner : Route("scanner", "Scanner Mode", Access.ANY_ROLE)

    data object Home : Route("home", "Home", Access.STAFF)

    // Students
    data object StudentList : Route("students", "Students", Access.STAFF)
    /** Only those whose parents cannot get messages. */
    data object StudentsUnreachable : Route("students/unreachable", "Parents who cannot get messages", Access.ADMIN_ONLY)
    data object StudentAdd : Route("students/add/{sectionId}", "Add student", Access.ADMIN_ONLY)
    data object StudentImportCsv : Route("students/import", "Import CSV", Access.ADMIN_ONLY)
    data object StudentBulkCards : Route("students/cards", "Bulk card sheet", Access.ADMIN_ONLY)
    data object StudentProfile : Route("students/profile/{studentId}", "Student profile", Access.STAFF)
    data object StudentEdit : Route("students/profile/{studentId}/edit", "Edit student", Access.ADMIN_ONLY)
    /** The same form, opened at the parent's number. */
    data object StudentContact : Route("students/profile/{studentId}/contact", "Parent's number", Access.ADMIN_ONLY)
    data object StudentGuardians : Route("students/profile/{studentId}/guardians", "Guardians", Access.STAFF)
    data object StudentQrCard : Route("students/profile/{studentId}/card", "Student card", Access.ADMIN_ONLY)

    // Examinations
    data object ExamsTermPicker : Route("exams", "Examinations", Access.STAFF)
    data object ExamsMarksEntry : Route("exams/term/{term}/marks/{sectionId}/{classSubjectId}", "Marks entry", Access.STAFF)
    data object ExamsResults : Route("exams/results/{term}/{sectionId}", "Class results", Access.STAFF)
    data object ExamsStudentReport : Route("exams/report/{term}/{studentId}", "Student report", Access.STAFF)
    data object ExamsConfig : Route("exams/max-marks/{classId}", "Total marks", Access.ADMIN_ONLY)
    data object ExamsGrading : Route("exams/grading", "Grading criteria", Access.ADMIN_ONLY)
    data object ExamsGradeLimits : Route("exams/grading/limits", "Grade limits", Access.ADMIN_ONLY)

    // Attendance
    data object AttendanceHome : Route("attendance", "Attendance", Access.STAFF)
    data object AttendanceTake : Route("attendance/class/{section}", "Take attendance", Access.STAFF)
    data object AttendanceWaiting : Route("attendance/waiting", "Saved on this phone", Access.STAFF)
    data object AttendanceReviewUnscanned : Route("attendance/review", "Review unscanned", Access.STAFF)
    data object AttendanceToday : Route("attendance/today", "Today", Access.STAFF)
    data object AttendanceReports : Route("attendance/reports", "Attendance reports", Access.STAFF)

    // Daily diary
    data object DiaryPicker : Route("diary", "Daily Diary", Access.STAFF)
    /** The same screen with the class already chosen. */
    data object DiaryOf : Route("diary/of/{sectionId}", "Daily Diary", Access.STAFF)
    data object DiaryEntryForm : Route("diary/{classId}/{sectionId}/{date}/entry", "Diary entry", Access.STAFF)
    data object DiaryPublish : Route("diary/{classId}/{sectionId}/{date}/publish", "Publish and send", Access.STAFF)

    // Sending on WhatsApp. Teachers open what an admin lets them send. The status screen serves results, notices and the diary.
    data object SendReportsWizard : Route("send-reports", "Send Reports", Access.STAFF)

    /** The same screen with the class and term already chosen. */
    data object SendReportsOf : Route("send-reports/of/{term}/{sectionId}", "Send Reports", Access.STAFF)
    data object SendReportsStatus : Route("send-reports/status/{batchId}", "Sending status", Access.STAFF)
    data object SendNoticeCompose : Route("send-notice", "Notices", Access.STAFF)
    data object SendNoticeWrite : Route("send-notice/write/{noticeId}", "Write a notice", Access.STAFF)
    data object SendNoticeAudience : Route("send-notice/{noticeId}/audience", "Send Notice", Access.STAFF)

    // Settings (admin only)
    data object SettingsHome : Route("settings", "Settings", Access.ADMIN_ONLY)
    data object SettingsSchool : Route("settings/school", "School name and language", Access.ADMIN_ONLY)
    data object SettingsSessions : Route("settings/sessions", "Academic sessions", Access.ADMIN_ONLY)
    data object SettingsStructure : Route("settings/structure", "Classes and sections", Access.ADMIN_ONLY)
    data object SettingsSubjects : Route("settings/subjects", "Subjects", Access.ADMIN_ONLY)
    data object SettingsTeachers : Route("settings/teachers", "Teachers", Access.ADMIN_ONLY)
    data object SettingsTeacher : Route("settings/teachers/{teacherId}", "Teacher", Access.ADMIN_ONLY)
    data object SettingsLateCutoff : Route("settings/late-cutoff", "Late cut-off", Access.ADMIN_ONLY)
    data object SettingsAdmission : Route("settings/admission-numbers", "Admission numbers", Access.ADMIN_ONLY)
    data object SettingsWhatsApp : Route("settings/whatsapp", "WhatsApp", Access.ADMIN_ONLY)
    data object SettingsAuditLogs : Route("settings/audit-logs", "Audit logs", Access.ADMIN_ONLY)

    // The platform owner
    data object Schools : Route("schools", "Schools", Access.OWNER_ONLY)
    data object School : Route("schools/{schoolId}", "School", Access.OWNER_ONLY)

    private companion object {
        // Android's regex engine refuses a closing brace without a backslash; the one on a computer, where the tests run, does not.
        @Suppress("RegExpRedundantEscape")
        val ARG_REGEX = Regex("\\{(\\w+)\\}")
    }
}

/** Every route, for the NavHost and for lookups. */
object RouteCatalog {
    val all: List<Route> = listOf(
        Route.Splash, Route.Login, Route.Scanner, Route.Home,
        Route.StudentList, Route.StudentsUnreachable, Route.StudentAdd, Route.StudentImportCsv, Route.StudentBulkCards,
        Route.StudentProfile, Route.StudentEdit, Route.StudentContact, Route.StudentGuardians, Route.StudentQrCard,
        Route.ExamsTermPicker, Route.ExamsMarksEntry, Route.ExamsResults,
        Route.ExamsStudentReport, Route.ExamsConfig, Route.ExamsGrading, Route.ExamsGradeLimits,
        Route.AttendanceHome, Route.AttendanceTake, Route.AttendanceWaiting, Route.AttendanceReviewUnscanned,
        Route.AttendanceToday, Route.AttendanceReports,
        Route.DiaryPicker, Route.DiaryOf, Route.DiaryEntryForm, Route.DiaryPublish,
        Route.SendReportsWizard, Route.SendReportsOf, Route.SendReportsStatus, Route.SendNoticeCompose, Route.SendNoticeWrite, Route.SendNoticeAudience,
        Route.SettingsHome, Route.SettingsSchool, Route.SettingsSessions, Route.SettingsStructure, Route.SettingsSubjects,
        Route.SettingsTeachers, Route.SettingsTeacher, Route.SettingsLateCutoff, Route.SettingsAdmission, Route.SettingsWhatsApp, Route.SettingsAuditLogs,
        Route.Schools, Route.School,
    )

    /** The tabs at the bottom, in order. */
    fun tabs(role: Role?): List<Route> = when (role) {
        Role.ADMIN -> listOf(Route.Home, Route.StudentList, Route.AttendanceHome, Route.ExamsTermPicker, Route.SendNoticeCompose)
        Role.TEACHER -> listOf(Route.Home, Route.AttendanceHome, Route.ExamsTermPicker, Route.DiaryPicker, Route.StudentList)
        Role.GATE, Role.OWNER, null -> emptyList()
    }

    /** Screens that belong to Home and keep the tabs in reach. The others have a form or a choice to finish first. */
    private val underHome = setOf(Route.SettingsHome, Route.SettingsTeachers, Route.SettingsStructure)

    /** The tab that [route] shows as chosen, or null when it is drawn without tabs. */
    fun tabOf(role: Role?, route: Route?): Route? = tabs(role).let { tabs -> if (route in tabs) route else Route.Home.takeIf { route in underHome && tabs.isNotEmpty() } }

    private val byPattern: Map<String, Route> = all.associateBy { it.pattern }

    fun fromPattern(pattern: String): Route? = byPattern[pattern]
}
