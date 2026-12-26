package com.school.sms.feature.attendance

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.Correction
import com.school.sms.core.database.DiaryChange
import com.school.sms.core.database.MarkChange
import com.school.sms.core.database.SendStep
import com.school.sms.core.database.SetupStep
import com.school.sms.core.database.canTryAgain
import com.school.sms.core.database.StudentStep
import com.school.sms.core.database.WaitingEntry
import com.school.sms.core.database.differences
import com.school.sms.core.database.isNew
import com.school.sms.core.database.mine
import com.school.sms.core.database.needsPerson
import com.school.sms.core.database.theirHomework
import com.school.sms.core.network.api.AttendanceConflict
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.HomeworkProblem
import com.school.sms.core.ui.components.MarkProblem
import com.school.sms.core.ui.components.SetupProblem
import com.school.sms.core.ui.components.StudentProblem
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.markText
import com.school.sms.core.ui.components.whyNot
import com.school.sms.core.ui.components.besideCutout
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.marginLine
import com.school.sms.core.ui.theme.RegisterColors
import java.time.LocalDate

/** Why an entry or a card was refused, in words for the person who holds the phone. */
internal fun why(reason: String) = when (reason) {
    "future_date", "future" -> R.string.why_future
    "weekly_off" -> R.string.why_day_off
    "outside_session" -> R.string.why_session
    "not_assigned" -> R.string.why_not_assigned
    "other_section" -> R.string.why_moved
    "not_enrolled", "student_removed", "unknown_student" -> R.string.why_not_enrolled
    "not_a_card" -> R.string.why_not_a_card
    "wrong_school" -> R.string.why_wrong_school
    "old_version" -> R.string.why_old_card
    "bad_signature" -> R.string.why_false_card
    "signed_out" -> R.string.why_signed_out
    else -> R.string.why_other
}

private fun stepText(kind: String) = when (kind) { StudentStep.ADD -> R.string.wait_student_add; StudentStep.EDIT -> R.string.wait_student_edit; StudentStep.CARD -> R.string.wait_student_card; else -> R.string.wait_student_remove }

/** "Class: Class 5" */
@Composable
private fun setupText(s: SetupStep): String {
    val what = stringResource(when (s.kind) {
        "sessions" -> R.string.wait_setup_session
        "classes" -> R.string.wait_setup_class
        "sections" -> R.string.wait_setup_section
        "subjects" -> R.string.wait_setup_subject
        "class-subjects" -> R.string.wait_setup_studied
        "teachers" -> R.string.wait_setup_teacher
        "teacher-assignments" -> R.string.wait_setup_given
        "grading" -> R.string.wait_setup_grades
        "exams" -> R.string.wait_setup_max
        else -> when (s.path) { "settings/attendance" -> R.string.wait_setup_times; "settings/school" -> R.string.wait_setup_school; else -> R.string.wait_setup_numbers }
    })
    return if (s.name.isEmpty()) what else "$what: \u2068${s.name}\u2069"
}

/** "Results to parents: 5-A, Term 1" */
@Composable
private fun sendText(s: SendStep): String {
    val what = stringResource(when (s.kind) {
        SendStep.LOCK -> R.string.wait_send_lock
        SendStep.REPORTS -> R.string.wait_send_reports
        SendStep.NOTICE -> R.string.wait_send_notice
        SendStep.NOTICE_SEND -> R.string.wait_send_notice_out
        else -> R.string.wait_send_diary
    })
    val term = if (s.kind == SendStep.LOCK || s.kind == SendStep.REPORTS) s.itemId.substringAfterLast(':').toIntOrNull() else null
    return "$what: \u2068${s.name}\u2069" + term?.let { stringResource(R.string.wait_send_term, it) }.orEmpty()
}

private fun whySend(s: SendStep) = when (s.problem) {
    "changed" -> if (s.kind == SendStep.NOTICE) R.string.wait_send_notice_changed else R.string.wait_send_changed
    "incomplete" -> R.string.wait_send_incomplete
    "not_allowed" -> R.string.wait_send_not_allowed
    "gone" -> R.string.wait_send_gone
    else -> R.string.wait_send_other
}

class WaitingActions(
    val remove: (Correction) -> Unit = {}, val dropMark: (MarkChange) -> Unit = {}, val insistMark: (MarkChange) -> Unit = {},
    val dropHomework: (DiaryChange) -> Unit = {}, val insistHomework: (DiaryChange) -> Unit = {},
    val dropStudent: (StudentStep) -> Unit = {}, val insistStudent: (StudentStep) -> Unit = {}, val correctStudent: (String) -> Unit = {},
    val dropSetup: (SetupStep) -> Unit = {}, val insistSetup: (SetupStep) -> Unit = {},
    val dropSend: (SendStep) -> Unit = {}, val sendAgain: (SendStep) -> Unit = {},
)

@Composable
fun WaitingScreen(
    state: WaitingUiState,
    onSettle: (AttendanceConflict, AttendanceStatus) -> Unit,
    onRemove: (WaitingEntry) -> Unit,
    onBack: () -> Unit,
    more: WaitingActions = WaitingActions(),
) {
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        SchoolTopAppBar(stringResource(R.string.wait_title), onNavigateBack = onBack, subtitle = stringResource(R.string.wait_subtitle))
        LazyColumn(Modifier.weight(1f).besideCutout().navigationBarsPadding()) {
            state.message?.let { item { Note(stringResource(it), RegisterColors.Red) } }
            if (state.waitingCount + state.problemCount == 0 && state.twice.orEmpty().isEmpty()) item { Note(stringResource(R.string.wait_nothing), RegisterColors.Green) }
            // What a person has to decide comes first; the rest goes by itself.
            if (state.problemCount > 0) {
                item { Section(pluralStringResource(R.plurals.wait_problems, state.problemCount, state.problemCount), RegisterColors.Red, RegisterColors.LightRed) }
                items(state.sends.filter { it.needsPerson }, key = { it.changeId }) { s ->
                    Line(null, sendText(s), stringResource(R.string.wait_send_not_sent), stringResource(whySend(s)), if (s.canTryAgain) ({ more.sendAgain(s) }) else null) { more.dropSend(s) }
                }
                items(state.students.filter { it.needsPerson }, key = { it.changeId }) {
                    StudentProblem("${it.name}, ${it.room}", it.problem, it.differences, { more.dropStudent(it) }, { more.insistStudent(it) }, if (it.kind == StudentStep.ADD) ({ more.correctStudent(it.studentId) }) else null)
                }
                items(state.setup.filter { it.needsPerson }, key = { it.changeId }) { SetupProblem(setupText(it), it.problem, it.differences, { more.dropSetup(it) }, { more.insistSetup(it) }, it.isNew) }
                items(state.marks.filter { it.needsPerson }, key = { it.changeId }) {
                    MarkProblem(stringResource(R.string.wait_mark_of, it.studentName, it.subject, it.room, it.termNo), it.value, it.theirs, it.theirName, it.problem, { more.dropMark(it) }, { more.insistMark(it) })
                }
                items(state.homework.filter { it.needsPerson }, key = { it.changeId }) {
                    HomeworkProblem("${it.subject}, ${it.room}, ${day(it.date)}", it.mine?.homework, it.theirHomework?.homework, it.problem, { more.dropHomework(it) }, { more.insistHomework(it) })
                }
                items(state.corrections.filter { it.problem != null }, key = { it.entryId }) { c -> Line(c.rollNo, c.studentName, "${stringResource(look(c.status).label)}, ${day(c.date)}", stringResource(whyNot(c.problem))) { more.remove(c) } }
                items(state.problems, key = { it.clientUuid }) { EntryRow(it) { onRemove(it) } }
            }
            if (state.waitingCount > 0) {
                item { Section(pluralStringResource(R.plurals.wait_count, state.waitingCount, state.waitingCount), RegisterColors.Ink, RegisterColors.Ground) }
                // What goes to parents can still be taken back.
                items(state.sends.filter { it.state == ChangeState.WAITING }, key = { it.changeId }) { s -> Line(null, sendText(s), stringResource(if (s.kind == SendStep.NOTICE) R.string.wait_send_notice_waits else R.string.wait_send_waits)) { more.dropSend(s) } }
                items(state.setup.filter { it.state == ChangeState.WAITING }, key = { it.changeId }) { Line(null, setupText(it), stringResource(when (it.method) { SetupStep.POST -> if (it.itemId == it.path) R.string.wait_setup_changed else R.string.wait_setup_new; SetupStep.DELETE -> R.string.wait_setup_removed; else -> R.string.wait_setup_changed })) }
                items(state.students.filter { it.state == ChangeState.WAITING }, key = { it.changeId }) { Line(null, it.name, stringResource(stepText(it.kind), it.room)) }
                items(state.waiting, key = { it.clientUuid }) { EntryRow(it) }
                items(state.corrections.filter { it.problem == null }, key = { it.entryId }) { Line(it.rollNo, it.studentName, "${stringResource(look(it.status).label)}, ${day(it.date)}") }
                items(state.marks.filter { it.state == ChangeState.WAITING }, key = { it.changeId }) {
                    Line(it.rollNo, it.studentName, stringResource(R.string.wait_mark, markText(it.value), it.subject, it.room, it.termNo))
                }
                items(state.homework.filter { it.state == ChangeState.WAITING }, key = { it.changeId }) { Line(null, "${it.subject}, ${it.room}", listOfNotNull(day(it.date), it.mine?.homework).joinToString(": ")) }
            }
            state.twice?.takeIf { it.isNotEmpty() }?.let { twice ->
                item { Section(pluralStringResource(R.plurals.wait_twice, twice.size, twice.size), RegisterColors.Amber, RegisterColors.LightAmber) }
                items(twice, key = { it.id }) { TwiceRow(it, !state.busy, onSettle) }
            }
            if (state.twice == null && state.twiceFailed) item { Note(stringResource(R.string.wait_twice_offline), RegisterColors.Quiet) }
        }
    }
}

@Composable
private fun Note(text: String, color: Color) = Text(text, Modifier.padding(16.dp), color = color, style = MaterialTheme.typography.bodyLarge)

@Composable
private fun Section(text: String, color: Color, ground: Color) = Text(
    text,
    Modifier.fillMaxWidth().background(ground).padding(horizontal = 16.dp, vertical = 11.dp).semantics { heading() },
    color = color,
    style = MaterialTheme.typography.titleMedium,
)

@Composable
private fun day(date: String) = SchoolTime.shortDate(LocalDate.parse(date), LocalConfiguration.current.locales[0])

@Composable
private fun EntryRow(entry: WaitingEntry, onRemove: (() -> Unit)? = null) {
    val at = SchoolTime.clock(entry.recordedAt, LocalConfiguration.current.locales[0])
    Line(entry.rollNo, entry.studentName.ifEmpty { stringResource(R.string.wait_unknown_child) }, "${stringResource(look(entry.status).label)}, ${day(entry.date)}, $at", entry.problem?.let { stringResource(why(it)) }, onRemove = onRemove)
}

@Composable
private fun Line(rollNo: Int?, title: String, detail: String, problem: String? = null, onAgain: (() -> Unit)? = null, onRemove: (() -> Unit)? = null) {
    Column(Modifier.marginLine(47.dp)) {
        Row(Modifier.heightIn(min = 60.dp).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(rollNo?.toString().orEmpty(), Modifier.width(47.dp), color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                Text(detail, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)
                if (problem != null) Text(problem, color = RegisterColors.Red, style = MaterialTheme.typography.bodyMedium)
            }
            Column(horizontalAlignment = Alignment.End) {
                if (onAgain != null) TextButton(onAgain) { Text(stringResource(R.string.wait_send_again)) }
                if (onRemove != null) TextButton(onRemove) { Text(stringResource(R.string.wait_remove)) }
            }
        }
        HorizontalDivider(color = RegisterColors.Rule)
    }
}

@Composable
private fun TwiceRow(c: AttendanceConflict, enabled: Boolean, onSettle: (AttendanceConflict, AttendanceStatus) -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    val first = stringResource(look(c.kept.status).label)
    val second = stringResource(look(c.rejectedStatus).label)
    val at = SchoolTime.clock(c.kept.markedAt, locale)
    val again = SchoolTime.clock(c.rejectedAt, locale)
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column {
            Text("${c.studentName}, ${SchoolTime.shortDate(LocalDate.parse(c.date), locale)}", style = MaterialTheme.typography.titleMedium)
            Text(
                c.kept.markedByName?.let { stringResource(R.string.wait_twice_text, it, first, at, second, again) } ?: stringResource(R.string.wait_twice_text_nobody, first, at, second, again),
                style = MaterialTheme.typography.bodyLarge,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SecondaryButton(stringResource(R.string.wait_keep, first), { onSettle(c, c.kept.status) }, Modifier.weight(1f), enabled)
            SecondaryButton(stringResource(R.string.wait_change_to, second), { onSettle(c, c.rejectedStatus) }, Modifier.weight(1f), enabled)
        }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}
