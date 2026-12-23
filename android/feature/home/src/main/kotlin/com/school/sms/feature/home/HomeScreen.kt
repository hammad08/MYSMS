package com.school.sms.feature.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.SectionDayStatus
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.HeaderButton
import com.school.sms.core.ui.components.LanguageSwitch
import com.school.sms.core.ui.components.RegisterMenuRow
import com.school.sms.core.ui.components.besideCutout
import com.school.sms.core.ui.components.marginLine
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.theme.RegisterColors
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import com.school.sms.core.ui.R as UiR

private const val NAMES_SHOWN = 3

@Composable
fun HomeScreen(
    me: Me,
    today: TodayState,
    phone: PhoneState,
    onOpen: (Route) -> Unit,
    onRetry: () -> Unit,
    onSignOut: () -> Unit,
    onLanguage: (String) -> Unit,
    date: LocalDate = SchoolTime.today(),
) {
    val admin = me.role == Role.ADMIN
    // Small phone or large letters: the green panel gives its room to attendance.
    val compact = LocalConfiguration.current.run { screenHeightDp / fontScale } < 700
    val sideways = LocalConfiguration.current.run { screenWidthDp > screenHeightDp }
    val top: @Composable () -> Unit = {
        Column(Modifier.fillMaxWidth().background(RegisterColors.Blue).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            TopLine(me, date, admin, compact, onOpen, onSignOut, onLanguage)
            AttendanceToday(today, onOpen, onRetry)
            Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                HeaderButton({ onOpen(Route.Scanner) }, Modifier.weight(1f).fillMaxHeight().heightIn(min = 52.dp), filled = true) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (!compact) Icon(painterResource(UiR.drawable.ic_scan), contentDescription = null, Modifier.size(22.dp))
                        Text(stringResource(R.string.home_scan), style = MaterialTheme.typography.labelLarge)
                    }
                }
                HeaderButton({ onOpen(Route.AttendanceTake) }, Modifier.weight(1f).fillMaxHeight().heightIn(min = 52.dp)) {
                    Text(stringResource(R.string.home_by_hand), style = MaterialTheme.typography.labelLarge)
                }
            }
        }
        if (phone.waiting > 0) PhoneStrip(pluralStringResource(R.plurals.home_waiting, phone.waiting, phone.waiting), RegisterColors.LightBlue, RegisterColors.Ink) { onOpen(Route.AttendanceWaiting) }
        if (phone.toCheck > 0) PhoneStrip(pluralStringResource(R.plurals.home_to_check, phone.toCheck, phone.toCheck), RegisterColors.LightAmber, RegisterColors.Amber) { onOpen(Route.AttendanceWaiting) }
    }
    val rows: @Composable () -> Unit = { Column(Modifier.marginLine(64.dp)) { if (admin) AdminRows(onOpen) else TeacherRows(me, onOpen) } }
    val send: @Composable () -> Unit = { if (admin) SendPanel { AdminSending(compact, onOpen) } else if (SENDING.any { it in me.permissions }) SendPanel { TeacherSending(me, onOpen) } }
    // The strip behind the clock and the battery stays blue, and nothing scrolls into it.
    val page = Modifier.fillMaxSize().background(RegisterColors.Blue).statusBarsPadding()
    if (sideways) Row(page.besideCutout()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) { top() }
        Column(Modifier.weight(1f).fillMaxHeight().background(MaterialTheme.colorScheme.background)) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) { rows() }
            send()
        }
    } else Column(page.background(MaterialTheme.colorScheme.background)) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            top()
            rows()
        }
        send()
    }
}

@Composable
private fun PhoneStrip(text: String, ground: Color, color: Color, onClick: () -> Unit) = Surface(onClick, Modifier.fillMaxWidth(), color = ground, contentColor = color) {
    Row(Modifier.heightIn(min = 44.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Icon(painterResource(UiR.drawable.ic_upload), contentDescription = null, Modifier.size(20.dp))
        Text(text, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
        Icon(painterResource(UiR.drawable.ic_chevron), contentDescription = null, Modifier.size(18.dp))
    }
}

@Composable
private fun TopLine(me: Me, date: LocalDate, admin: Boolean, compact: Boolean, onOpen: (Route) -> Unit, onSignOut: () -> Unit, onLanguage: (String) -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    val comma = if (locale.language == "ur") "،" else ","
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.weight(1f)) {
            Text(date.format(DateTimeFormatter.ofPattern("EEEE'$comma' d MMMM", locale)), Modifier.semantics { heading() }, color = Color.White, style = MaterialTheme.typography.headlineSmall)
            Text(if (admin) me.schoolName.orEmpty() else stringResource(R.string.home_teacher, me.name), color = Color.White, maxLines = if (compact) 1 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
        }
        LanguageSwitch(onLanguage)
        // An admin signs out in Settings.
        if (admin) HeaderButton({ onOpen(Route.SettingsHome) }) { Icon(painterResource(UiR.drawable.ic_settings), stringResource(R.string.home_settings), Modifier.size(22.dp)) }
        else HeaderButton(onSignOut) { Icon(painterResource(UiR.drawable.ic_signout), stringResource(R.string.home_sign_out), Modifier.size(22.dp)) }
    }
}

private val SectionDayStatus.label get() = sectionLabel(className, sectionName)

@Composable
private fun AttendanceToday(today: TodayState, onOpen: (Route) -> Unit, onRetry: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.home_attendance), Modifier.weight(1f).semantics { heading() }, color = Color.White, style = MaterialTheme.typography.titleLarge)
            HeaderButton({ onOpen(Route.AttendanceReports) }) { Text(stringResource(R.string.home_reports), style = MaterialTheme.typography.bodyLarge) }
        }
        when (today) {
            TodayState.Loading -> Line(stringResource(R.string.home_loading))
            is TodayState.Failed -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Line(messageText(if (today.offline) UiR.string.ui_offline else UiR.string.ui_unexpected), Modifier.weight(1f))
                HeaderButton(onRetry) { Text(stringResource(UiR.string.ui_try_again), style = MaterialTheme.typography.bodyMedium) }
            }
            is TodayState.Loaded -> Marked(today.status)
        }
    }
}

@Composable
private fun Marked(day: AttendanceDayStatus) {
    val left = day.sections.filterNot { it.saved }
    val only = day.sections.singleOrNull()
    when {
        day.dayOff -> Line(stringResource(R.string.home_day_off))
        day.sections.isEmpty() -> Line(stringResource(R.string.home_no_sections))
        only != null -> Line(stringResource(if (only.saved) R.string.home_one_marked else R.string.home_one_not_marked, only.label))
        else -> {
            // One box per class; the sentence below says the same to a screen reader.
            Row(Modifier.fillMaxWidth().clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(if (day.sections.size > 24) 2.dp else 4.dp)) {
                day.sections.forEach {
                    val shape = RoundedCornerShape(2.dp)
                    Box(Modifier.weight(1f).height(14.dp).background(if (it.saved) Color.White else Color.Transparent, shape).border(1.5.dp, Color.White, shape))
                }
            }
            if (left.isEmpty()) {
                Line(stringResource(R.string.home_all_marked))
            } else {
                val names = left.take(NAMES_SHOWN).joinToString(stringResource(R.string.home_list_separator)) { it.label }
                val more = left.size - NAMES_SHOWN
                Line(
                    stringResource(R.string.home_marked_count, day.sections.size - left.size, day.sections.size) + " " +
                        if (more > 0) stringResource(R.string.home_left_more, names, more) else stringResource(R.string.home_left, names),
                )
            }
        }
    }
}

@Composable
private fun Line(text: String, modifier: Modifier = Modifier) = Text(text, modifier, color = Color.White, style = MaterialTheme.typography.bodyMedium)

@Composable
private fun AdminRows(onOpen: (Route) -> Unit) {
    RegisterMenuRow(painterResource(UiR.drawable.ic_students), stringResource(R.string.home_students), stringResource(R.string.home_students_detail), { onOpen(Route.StudentList) })
    RegisterMenuRow(painterResource(UiR.drawable.ic_exams), stringResource(R.string.home_exams), stringResource(R.string.home_exams_detail), { onOpen(Route.ExamsTermPicker) })
    RegisterMenuRow(painterResource(UiR.drawable.ic_diary), stringResource(R.string.home_diary), stringResource(R.string.home_diary_detail), { onOpen(Route.DiaryPicker) })
}

@Composable
private fun TeacherRows(me: Me, onOpen: (Route) -> Unit) {
    val classes = me.assignments.mapNotNull { it.sectionLabel }.distinct().joinToString(stringResource(R.string.home_list_separator)).ifEmpty { null }
    RegisterMenuRow(painterResource(UiR.drawable.ic_exams), stringResource(R.string.home_enter_marks), me.assignments.mapNotNull { it.subjectName }.distinct().joinToString(stringResource(R.string.home_list_separator)).ifEmpty { null }, { onOpen(Route.ExamsTermPicker) })
    RegisterMenuRow(painterResource(UiR.drawable.ic_diary), stringResource(R.string.home_diary), stringResource(R.string.home_diary_detail), { onOpen(Route.DiaryPicker) })
    RegisterMenuRow(painterResource(UiR.drawable.ic_students), stringResource(R.string.home_my_students), classes, { onOpen(Route.StudentList) })
    // Whoever may send notices has the button at the bottom; the others write them for the admin to send.
    if ("notices.send_scoped" !in me.permissions) RegisterMenuRow(painterResource(UiR.drawable.ic_notice), stringResource(R.string.home_write_notice), stringResource(R.string.home_write_notice_detail), { onOpen(Route.SendNoticeCompose) })
}

@Composable
private fun SendPanel(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().background(RegisterColors.Green).navigationBarsPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(stringResource(R.string.home_send), Modifier.semantics { heading() }, color = Color.White, style = MaterialTheme.typography.titleMedium)
        content()
    }
}

@Composable
private fun AdminSending(compact: Boolean, onOpen: (Route) -> Unit) {
    Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        SendCard(UiR.drawable.ic_report, R.string.home_send_reports, R.string.home_send_reports_detail, compact, Modifier.weight(1f)) { onOpen(Route.SendReportsWizard) }
        SendCard(UiR.drawable.ic_notice, R.string.home_send_notice, R.string.home_send_notice_detail, compact, Modifier.weight(1f)) { onOpen(Route.SendNoticeCompose) }
    }
}

@Composable
private fun SendCard(icon: Int, title: Int, detail: Int, compact: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Surface(onClick, modifier.fillMaxHeight(), shape = MaterialTheme.shapes.small, color = Color.White, contentColor = RegisterColors.Ink) {
        if (compact) Box(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 6.dp, vertical = 4.dp), contentAlignment = Alignment.Center) {
            Text(stringResource(title), textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge)
        } else Column(Modifier.padding(14.dp)) {
            Icon(painterResource(icon), contentDescription = null, Modifier.size(30.dp), tint = RegisterColors.Green)
            Spacer(Modifier.height(12.dp))
            Text(stringResource(title), style = MaterialTheme.typography.titleLarge)
            Text(stringResource(detail), style = MaterialTheme.typography.bodySmall, color = RegisterColors.Quiet)
        }
    }
}

/** What an admin can let a teacher send. */
private val SENDING = listOf("results.send_scoped", "notices.send_scoped", "diary.send_scoped")

@Composable
private fun TeacherSending(me: Me, onOpen: (Route) -> Unit) {
    val (results, notices, diary) = SENDING.map { it in me.permissions }
    if (results || notices) Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (results) SendCard(UiR.drawable.ic_report, R.string.home_send_reports, R.string.home_send_reports_detail, true, Modifier.weight(1f)) { onOpen(Route.SendReportsWizard) }
        if (notices) SendCard(UiR.drawable.ic_notice, R.string.home_send_notice, R.string.home_send_notice_detail, true, Modifier.weight(1f)) { onOpen(Route.SendNoticeCompose) }
    }
    if (diary) Surface({ onOpen(Route.DiaryPicker) }, Modifier.fillMaxWidth().heightIn(min = 54.dp), shape = MaterialTheme.shapes.small, color = Color.White, contentColor = RegisterColors.Green) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
            Icon(painterResource(UiR.drawable.ic_diary), contentDescription = null, Modifier.size(24.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.home_send_diary), style = MaterialTheme.typography.labelLarge)
        }
    }
}
