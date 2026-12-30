package com.school.sms.feature.home

import com.school.sms.core.ui.notRunningText
import com.school.sms.core.network.api.Session
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.HomeSchool
import com.school.sms.core.network.api.HomeSummary
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.SectionDayStatus
import com.school.sms.core.network.isSendingOn
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.ComingSoon
import com.school.sms.core.ui.components.HeaderButton
import com.school.sms.core.ui.components.LanguageSwitch
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.WorkRow
import com.school.sms.core.ui.components.besideCutout
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.theme.RegisterColors
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import com.school.sms.core.ui.R as UiR

private const val NAMES_SHOWN = 4

/** In place of the id of a notice: one that is not written yet. */
private const val NEW = "new"

/** An empty school is set up first; everything else on Home would be about nothing. */
internal val HomeSchool.isSetUp get() = hasSession && sections > 0 && sectionsWithSubjects > 0 && students > 0

private val SectionDayStatus.label get() = sectionLabel(className, sectionName)

/** The first screen: how today stands, and what is left to do. [onOpen] takes a path. */
@Composable
fun HomeScreen(
    me: Me,
    today: TodayState,
    phone: PhoneState,
    work: HomeSummary?,
    onOpen: (String) -> Unit,
    onRetry: () -> Unit,
    onSignOut: () -> Unit,
    onLanguage: (String) -> Unit,
    date: LocalDate = SchoolTime.today(),
) {
    val admin = me.role == Role.ADMIN
    val open = { route: Route -> onOpen(route.pattern) }
    val setup = work?.school?.takeUnless { it.isSetUp }
    val first: @Composable () -> Unit = {
        when {
            setup != null -> SetupGuide(setup, open)
            admin -> AdminToday(today, open, onRetry)
            else -> TeacherToday(today, onOpen, onRetry)
        }
        if (admin && setup == null) ManageSchool(open)
    }
    val second: @Composable () -> Unit = {
        if (setup != null) ManageSchool(open) else {
            if (admin) Attention(today, phone, work?.school, me.isSendingOn, open)
            else {
                OnPhone(phone, open)
                TeacherWork(work, onOpen)
            }
            Sending(me, onOpen)
        }
    }
    val sideways = LocalConfiguration.current.run { screenWidthDp > screenHeightDp }
    // The strip behind the clock and the battery stays blue, and nothing scrolls into it.
    Column(Modifier.fillMaxSize().background(RegisterColors.Blue).statusBarsPadding()) {
        TopLine(me, date, admin, onSignOut, onLanguage)
        val ground = Modifier.weight(1f).background(MaterialTheme.colorScheme.background)
        if (sideways) Row(ground.besideCutout()) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).navigationBarsPadding()) { first() }
            VerticalDivider(color = RegisterColors.Rule)
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).navigationBarsPadding()) { second() }
        } else Column(ground.verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            first()
            second()
        }
    }
}

@Composable
private fun TopLine(me: Me, date: LocalDate, admin: Boolean, onSignOut: () -> Unit, onLanguage: (String) -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    val comma = if (locale.language == "ur") "،" else ","
    Row(Modifier.fillMaxWidth().besideCutout().padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(if (admin) me.schoolName.orEmpty() else me.name, Modifier.semantics { heading() }, color = Color.White, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.headlineSmall)
            Text(date.format(DateTimeFormatter.ofPattern("EEEE'$comma' d MMMM", locale)), color = Color.White, style = MaterialTheme.typography.bodyMedium)
        }
        LanguageSwitch(onLanguage)
        // An admin signs out in Settings.
        if (!admin) HeaderButton(onSignOut) { Icon(painterResource(UiR.drawable.ic_signout), stringResource(R.string.home_sign_out), Modifier.size(22.dp)) }
    }
}

@Composable
private fun ScanButton(open: (Route) -> Unit) = Button({ open(Route.Scanner) }, Modifier.fillMaxWidth().heightIn(min = 54.dp), shape = MaterialTheme.shapes.small) {
    Icon(painterResource(UiR.drawable.ic_scan), contentDescription = null, Modifier.size(22.dp))
    Text(stringResource(R.string.home_scan), Modifier.padding(start = 10.dp))
}

@Composable
private fun Line(text: String, modifier: Modifier = Modifier) = Text(text, modifier, style = MaterialTheme.typography.bodyLarge)

/** The part of today that needs the server. Scanning works without it. */
@Composable
private fun NotLoaded(today: TodayState, onRetry: () -> Unit) = when (today) {
    is TodayState.Failed -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Line(messageText(if (today.offline) UiR.string.ui_offline else UiR.string.ui_unexpected), Modifier.weight(1f))
        SecondaryButton(stringResource(UiR.string.ui_try_again), onRetry)
    }
    else -> Line(stringResource(R.string.home_loading))
}

@Composable
private fun AdminToday(today: TodayState, open: (Route) -> Unit, onRetry: () -> Unit) {
    val day = (today as? TodayState.Loaded)?.status
    val counts = day?.sections.orEmpty().filter { it.saved }.mapNotNull { it.counts }
    if (day != null && !day.dayOff && counts.isNotEmpty()) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Number(counts.sumOf { it.present + it.late }, stringResource(R.string.home_present), RegisterColors.Ink, Modifier.weight(1f))
            VerticalDivider(color = RegisterColors.Rule)
            Number(counts.sumOf { it.absent }, stringResource(R.string.home_absent), RegisterColors.Red, Modifier.weight(1f))
            VerticalDivider(color = RegisterColors.Rule)
            Number(counts.sumOf { it.leave }, stringResource(R.string.home_leave), RegisterColors.Blue, Modifier.weight(1f))
        }
        HorizontalDivider(color = RegisterColors.Rule)
    }
    Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(10.dp)) {
        if (day == null) NotLoaded(today, onRetry) else Line(progress(day, (today as? TodayState.Loaded)?.year))
        if (day?.dayOff != true) ScanButton(open)
    }
}

@Composable
private fun progress(day: AttendanceDayStatus, year: Session?): String {
    val saved = day.sections.count { it.saved }
    return when {
        day.dayOff -> stringResource(R.string.home_day_off)
        year != null -> notRunningText(year, LocalDate.parse(day.date))
        day.sections.isEmpty() -> stringResource(R.string.home_no_sections)
        saved == 0 -> stringResource(R.string.home_none_marked)
        saved == day.sections.size -> stringResource(R.string.home_all_marked)
        else -> stringResource(R.string.home_marked_count, saved, day.sections.size)
    }
}

@Composable
private fun Number(n: Int, label: String, color: Color, modifier: Modifier) = Column(modifier.semantics(mergeDescendants = true) {}.padding(start = 16.dp, top = 10.dp, bottom = 10.dp)) {
    Text("$n", color = color, style = MaterialTheme.typography.headlineMedium)
    Text(label, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun ManageSchool(open: (Route) -> Unit) {
    Heading(stringResource(R.string.home_manage))
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        listOf(
            Triple(UiR.drawable.ic_teacher, R.string.home_teachers, Route.SettingsTeachers), Triple(UiR.drawable.ic_school, R.string.home_classes, Route.SettingsStructure),
            Triple(UiR.drawable.ic_diary, R.string.home_diary, Route.DiaryPicker), Triple(UiR.drawable.ic_settings, R.string.home_settings, Route.SettingsHome),
        ).forEach { (icon, label, route) ->
            Column(
                Modifier.weight(1f).fillMaxHeight().clickable(role = androidx.compose.ui.semantics.Role.Button) { open(route) }.padding(horizontal = 2.dp, vertical = 12.dp),
                Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally,
            ) {
                Icon(painterResource(icon), contentDescription = null, Modifier.size(28.dp), tint = RegisterColors.Blue)
                Text(stringResource(label), textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

/** What waits on this phone or was marked twice, for whoever took the attendance. */
@Composable
private fun OnPhone(phone: PhoneState, open: (Route) -> Unit) {
    val go = { open(Route.AttendanceWaiting) }
    if (phone.twice > 0) WorkRow(painterResource(UiR.drawable.ic_warning), pluralStringResource(R.plurals.home_twice, phone.twice, phone.twice), stringResource(R.string.home_twice_detail), RegisterColors.Amber, onClick = go)
    if (phone.refused > 0) WorkRow(painterResource(UiR.drawable.ic_warning), pluralStringResource(R.plurals.home_refused, phone.refused, phone.refused), stringResource(R.string.home_refused_detail), RegisterColors.Amber, onClick = go)
    if (phone.waiting > 0) WorkRow(painterResource(UiR.drawable.ic_upload), pluralStringResource(R.plurals.home_waiting, phone.waiting, phone.waiting), stringResource(if (phone.late) R.string.home_waiting_late else R.string.home_waiting_detail), if (phone.late) RegisterColors.Amber else RegisterColors.Blue, onClick = go)
}

@Composable
private fun Attention(today: TodayState, phone: PhoneState, school: HomeSchool?, sendingOn: Boolean, open: (Route) -> Unit) {
    val left = (today as? TodayState.Loaded)?.status?.takeUnless { it.dayOff }?.sections.orEmpty().filterNot { it.saved }
    Heading(stringResource(R.string.home_attention))
    OnPhone(phone, open)
    if (left.isNotEmpty()) {
        val names = left.take(NAMES_SHOWN).joinToString(stringResource(R.string.home_list_separator)) { it.label }
        val more = left.size - NAMES_SHOWN
        WorkRow(
            painterResource(UiR.drawable.ic_exams), pluralStringResource(R.plurals.home_left, left.size, left.size),
            if (more > 0) stringResource(R.string.home_and_more, names, more) else names, RegisterColors.Amber,
        ) { open(Route.AttendanceHome) }
    }
    // A notice that nobody can send yet does not wait for the admin.
    val notices = school?.noticesToCheck?.takeIf { sendingOn } ?: 0
    if (notices > 0) WorkRow(
        painterResource(UiR.drawable.ic_notice), pluralStringResource(R.plurals.home_notices, notices, notices), school?.noticeFrom?.let { stringResource(R.string.home_written_by, it) }, RegisterColors.Amber,
    ) { open(Route.SendNoticeCompose) }
    val unreachable = school?.unreachableStudents ?: 0
    if (unreachable > 0) WorkRow(
        painterResource(UiR.drawable.ic_students), pluralStringResource(R.plurals.home_unreachable, unreachable, unreachable), stringResource(R.string.home_unreachable_detail), RegisterColors.Amber,
    ) { open(Route.StudentsUnreachable) }
    if (school != null && today is TodayState.Loaded && left.isEmpty() && notices + unreachable + phone.twice + phone.refused + phone.waiting == 0)
        Text(stringResource(R.string.home_nothing), Modifier.padding(16.dp), color = RegisterColors.Green, style = MaterialTheme.typography.bodyLarge)
}

@Composable
private fun TeacherToday(today: TodayState, onOpen: (String) -> Unit, onRetry: () -> Unit) {
    val day = (today as? TodayState.Loaded)?.status
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(10.dp)) {
        when {
            day == null -> NotLoaded(today, onRetry)
            day.dayOff || day.sections.isEmpty() -> Line(progress(day, (today as? TodayState.Loaded)?.year))
        }
        if (day?.dayOff != true) ScanButton { onOpen(it.pattern) }
    }
    if (day != null && !day.dayOff && day.sections.isNotEmpty()) {
        Heading(stringResource(R.string.home_attendance))
        day.sections.sortedBy { it.saved }.forEach { s ->
            val absent = s.counts?.absent ?: 0
            WorkRow(
                painterResource(UiR.drawable.ic_exams), s.label,
                if (!s.saved) stringResource(R.string.home_not_marked) else if (absent == 0) stringResource(R.string.home_saved_all) else pluralStringResource(R.plurals.home_saved_absent, absent, absent),
                if (s.saved) RegisterColors.Green else RegisterColors.Amber, if (s.saved) null else stringResource(R.string.home_start),
            ) { onOpen(Route.AttendanceTake.path(s.sectionId)) }
        }
    }
}

@Composable
private fun TeacherWork(work: HomeSummary?, onOpen: (String) -> Unit) {
    val diary = work?.diary.orEmpty().filter { it.subjects > 0 }
    if (diary.isNotEmpty()) {
        Heading(stringResource(R.string.home_homework))
        diary.sortedBy { it.written == it.subjects }.forEach { d ->
            val done = d.written >= d.subjects
            WorkRow(
                painterResource(UiR.drawable.ic_diary), sectionLabel(d.className, d.sectionName),
                if (done) stringResource(R.string.home_homework_done) else stringResource(R.string.home_homework_left, d.written, d.subjects),
                if (done) RegisterColors.Green else RegisterColors.Amber, if (done) null else stringResource(R.string.home_write),
            ) { onOpen(Route.DiaryOf.path(d.sectionId)) }
        }
    }
    val marks = work?.marks.orEmpty()
    if (marks.isNotEmpty()) {
        Heading(stringResource(R.string.home_marks))
        marks.forEach { m ->
            WorkRow(
                painterResource(UiR.drawable.ic_report), stringResource(R.string.home_subject_of, m.subjectName, sectionLabel(m.className, m.sectionName)),
                stringResource(R.string.home_marks_left, m.termNo, m.left, m.total), button = stringResource(R.string.home_enter),
            ) { onOpen(Route.ExamsMarksEntry.path("${m.termNo}", m.sectionId, m.classSubjectId)) }
        }
    }
}

/** The steps in the order in which each needs the one before it. */
@Composable
private fun SetupGuide(school: HomeSchool, open: (Route) -> Unit) {
    class Step(val title: Int, val detail: Int, val done: Boolean, val route: Route)
    val steps = listOf(
        Step(R.string.setup_session, R.string.setup_session_detail, school.hasSession, Route.SettingsSessions),
        Step(R.string.setup_classes, R.string.setup_classes_detail, school.sections > 0, Route.SettingsStructure),
        Step(R.string.setup_subjects, R.string.setup_subjects_detail, school.sectionsWithSubjects > 0, Route.SettingsSubjects),
        Step(R.string.setup_teachers, R.string.setup_teachers_detail, school.teachers > 0, Route.SettingsTeachers),
        Step(R.string.setup_students, R.string.setup_students_detail, school.students > 0, Route.StudentList),
    )
    val next = steps.firstOrNull { !it.done }
    Column(Modifier.fillMaxWidth().background(RegisterColors.LightBlue).padding(16.dp), Arrangement.spacedBy(4.dp)) {
        Text(stringResource(R.string.setup_title), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        Text(stringResource(R.string.setup_text, steps.count { it.done }, steps.size), style = MaterialTheme.typography.bodyMedium)
    }
    steps.forEachIndexed { i, step ->
        val done = stringResource(R.string.setup_done)
        WorkRow(
            painterResource(if (step.done) UiR.drawable.ic_check else UiR.drawable.ic_add), stringResource(R.string.setup_step, i + 1, stringResource(step.title)), if (step.done) done else stringResource(step.detail),
            if (step.done) RegisterColors.Green else if (step === next) RegisterColors.Blue else RegisterColors.Quiet, if (step === next) stringResource(R.string.home_start) else null,
        ) { open(step.route) }
    }
}

/** What this person may send. A teacher who may not send notices writes them for the admin. All of it is grey until WhatsApp is connected. */
@Composable
private fun Sending(me: Me, onOpen: (String) -> Unit) {
    val admin = me.role == Role.ADMIN
    val soon = !me.isSendingOn
    fun may(what: String) = admin || "$what.send_scoped" in me.permissions
    val cards = listOfNotNull(
        Triple(R.string.home_send_reports, R.string.home_send_reports_detail, Route.SendReportsWizard.pattern).takeIf { may("results") },
        Triple(R.string.home_send_notice, R.string.home_send_notice_detail, if (admin) Route.SendNoticeWrite.path(NEW) else Route.SendNoticeCompose.pattern).takeIf { may("notices") },
    )
    Heading(stringResource(R.string.home_send))
    if (soon) Hint(stringResource(UiR.string.ui_soon_why), Modifier.padding(start = 16.dp, top = 12.dp, end = 16.dp))
    if (cards.isNotEmpty()) Row(Modifier.height(IntrinsicSize.Min).padding(16.dp), Arrangement.spacedBy(10.dp)) {
        cards.forEach { (title, detail, path) ->
            Surface(
                { onOpen(path) }, Modifier.weight(1f).fillMaxHeight(), enabled = !soon, shape = MaterialTheme.shapes.small, color = if (soon) RegisterColors.Ground else Color.White,
                contentColor = if (soon) RegisterColors.Quiet else RegisterColors.Ink, border = BorderStroke(1.5.dp, if (soon) RegisterColors.Rule else RegisterColors.Blue),
            ) {
                Column(Modifier.padding(12.dp)) {
                    Text(stringResource(title), style = MaterialTheme.typography.titleMedium)
                    Text(stringResource(detail), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)
                    if (soon) ComingSoon(Modifier.padding(top = 8.dp))
                }
            }
        }
    }
    if (!admin && cards.isNotEmpty()) HorizontalDivider(color = RegisterColors.Rule)
    if (!admin && may("diary")) WorkRow(painterResource(UiR.drawable.ic_diary), stringResource(R.string.home_send_diary), stringResource(R.string.home_send_diary_detail), soon = soon) { onOpen(Route.DiaryPicker.pattern) }
    if (!may("notices")) WorkRow(painterResource(UiR.drawable.ic_notice), stringResource(R.string.home_write_notice), stringResource(R.string.home_write_notice_detail), soon = soon) { onOpen(Route.SendNoticeCompose.pattern) }
}
