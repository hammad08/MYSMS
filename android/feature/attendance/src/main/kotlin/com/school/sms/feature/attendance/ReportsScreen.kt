package com.school.sms.feature.attendance

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.MonthlyReport
import com.school.sms.core.network.api.MonthlyReportRow
import com.school.sms.core.network.api.SectionDayStatus
import com.school.sms.core.network.api.StatusCounts
import com.school.sms.core.network.api.StudentAttendanceReport
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.ErrorState
import com.school.sms.core.ui.components.HeaderChoice
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PickDate
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import com.school.sms.core.ui.R as UiR

class ReportsActions(
    val kind: (ReportKind) -> Unit, val date: (LocalDate) -> Unit, val month: (YearMonth) -> Unit, val wholeSession: () -> Unit, val choose: (Boolean) -> Unit,
    val section: (SectionDayStatus) -> Unit, val pupil: (Pupil) -> Unit, val open: (SectionDayStatus?) -> Unit, val file: (name: String) -> Unit, val retry: () -> Unit,
)

private val SectionDayStatus.label get() = sectionLabel(className, sectionName)
private fun ltr(text: String) = "\u2066$text\u2069"
private fun monthName(m: YearMonth, locale: Locale) = m.format(DateTimeFormatter.ofPattern("LLLL yyyy", locale))

/** A name may hold signs that a file name cannot. */
private fun fileName(text: String) = text.replace(Regex("\\p{Z}+"), " ").replace(Regex("[^\\p{L}\\p{M}\\p{N} -]"), "").trim() + ".csv"

/** Connects the screen to Android's own "Save as" page. */
@Composable
fun ReportsRoute(model: ReportsViewModel, state: ReportsState, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var file by remember { mutableStateOf<ByteArray?>(null) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { uri: Uri? ->
        val bytes = file
        file = null
        if (uri != null) scope.launch {
            // Without bytes, Android closed the app while the person chose a folder.
            val ok = bytes != null && withContext(Dispatchers.IO) {
                try {
                    context.contentResolver.openOutputStream(uri, "wt")?.use { it.write(bytes) } != null
                } catch (_: IOException) {
                    false
                }
            }
            model.fileSaved(ok)
        }
    }
    ReportsScreen(
        state,
        ReportsActions(model::kind, model::date, model::month, model::wholeSession, model::choose, model::section, model::pupil, model::open, { name -> model.file { file = it; save.launch(name) } }, model::refresh),
        onBack,
    )
}

@Composable
fun ReportsScreen(state: ReportsState, act: ReportsActions, onBack: () -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    var picking by remember { mutableStateOf(false) }
    val room = state.section?.label
    val sideways = LocalConfiguration.current.run { screenWidthDp > screenHeightDp }
    // With little height, the buttons scroll with the report instead of taking its room.
    val low = sideways || LocalConfiguration.current.run { screenHeightDp / fontScale } < 700
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        SchoolTopAppBar(
            stringResource(R.string.rep_title), onNavigateBack = onBack,
            subtitle = when (state.kind) {
                ReportKind.DAY -> SchoolTime.shortDate(state.date, locale) + " " + state.date.year
                ReportKind.MONTH -> monthName(state.yearMonth, locale)
                ReportKind.STUDENT -> state.pupil?.name ?: " "
            },
            actions = {
                val choose = stringResource(when (state.kind) {
                    ReportKind.DAY -> R.string.att_date
                    ReportKind.MONTH -> R.string.att_choose
                    ReportKind.STUDENT -> R.string.rep_choose
                })
                HeaderChoice(room.takeIf { state.kind == ReportKind.MONTH } ?: choose, choose, Modifier.padding(end = 12.dp)) { if (state.kind == ReportKind.DAY) picking = true else act.choose(true) }
            },
        )
        PageBody {
            if (sideways) Row(Modifier.background(RegisterColors.Ground).padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Kinds(state.kind, act.kind, Modifier.weight(1f).padding(start = 16.dp, top = 6.dp))
                Time(state, act, Modifier.weight(1f))
            } else Column(Modifier.background(RegisterColors.Ground)) {
                Kinds(state.kind, act.kind, Modifier.padding(start = 16.dp, top = 12.dp, end = 16.dp))
                Time(state, act, Modifier.fillMaxWidth())
            }
            HorizontalDivider(color = RegisterColors.Rule)
            val chosen = when (state.kind) {
                ReportKind.DAY -> true
                ReportKind.MONTH -> state.section != null
                ReportKind.STUDENT -> state.pupil != null
            }
            val csv = when {
                state.month != null && state.month.dates.isNotEmpty() -> "$room ${state.yearMonth}"
                state.student != null && state.student.entries.isNotEmpty() -> "${state.pupil?.name} ${if (state.wholeSession) "${state.student.from} ${state.student.to}" else state.yearMonth}"
                else -> null
            }
            val session = state.student != null && !state.wholeSession
            val message = state.message.takeIf { state.opened == null && !state.choosing }
            val buttons: (@Composable () -> Unit)? = if (csv == null && !session && message == null) null else ({
                Column(Modifier.fillMaxWidth().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp), Arrangement.spacedBy(8.dp)) {
                    Message(message)
                    if (csv != null) SecondaryButton(stringResource(R.string.rep_file), { act.file(fileName(csv)) }, Modifier.fillMaxWidth(), enabled = !state.busy)
                    if (session) PrimaryButton(stringResource(R.string.rep_whole_session), act.wholeSession, Modifier.fillMaxWidth())
                }
            })
            val end: @Composable () -> Unit = {
                if (low) buttons?.invoke()
                if (low || buttons == null) Spacer(Modifier.navigationBarsPadding())
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when {
                    state.failure != null -> ErrorState(messageText(state.failure), onRetry = act.retry)
                    !chosen && !state.loading -> Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Hint(stringResource(if (state.sections.isEmpty()) R.string.att_no_classes else if (state.kind == ReportKind.MONTH) R.string.rep_choose_class else R.string.rep_choose_student))
                        if (state.sections.isNotEmpty()) SecondaryButton(stringResource(if (state.kind == ReportKind.MONTH) R.string.att_choose else R.string.rep_choose), { act.choose(true) }, Modifier.fillMaxWidth())
                    }
                    state.day != null -> DayReport(state.day, act.open, end)
                    state.month != null -> MonthReport(state.month, { act.pupil(Pupil(it.studentId, it.name)) }, end)
                    state.student != null -> StudentReport(state, state.student, act.month, end)
                    else -> LoadingState()
                }
            }
            if (!low && buttons != null) {
                HorizontalDivider(color = RegisterColors.Rule)
                Box(Modifier.navigationBarsPadding()) { buttons() }
            }
        }
    }
    if (picking) PickDate(state.date, state.today.year - 1..state.today.year, { it <= state.today }, { act.date(it); picking = false }) { picking = false }
    if (state.choosing) ChoosePanel(state, act)
    state.opened?.let { NamesPanel(state, it, act) }
}

@Composable
private fun Message(@StringRes message: Int?) {
    if (message == R.string.rep_file_saved) Text(stringResource(message), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = RegisterColors.Green, style = MaterialTheme.typography.bodyMedium)
    else Problem(message)
}

@Composable
private fun Kinds(chosen: ReportKind, onChoose: (ReportKind) -> Unit, modifier: Modifier) = Row(modifier, Arrangement.spacedBy(8.dp)) {
    listOf(ReportKind.DAY to R.string.rep_day, ReportKind.MONTH to R.string.rep_month, ReportKind.STUDENT to R.string.rep_student).forEach { (kind, label) ->
        ChoiceButton(stringResource(label), kind == chosen, Modifier.weight(1f)) { onChoose(kind) }
    }
}

@Composable
private fun Time(state: ReportsState, act: ReportsActions, modifier: Modifier) {
    val locale = LocalConfiguration.current.locales[0]
    when {
        state.kind == ReportKind.DAY -> Stepper(SchoolTime.shortDate(state.date, locale), modifier, R.string.rep_day_before, R.string.rep_day_after, state.date < state.today, { act.date(state.date.minusDays(1)) }) { act.date(state.date.plusDays(1)) }
        state.kind == ReportKind.STUDENT && state.wholeSession -> Stepper(stringResource(R.string.rep_session), modifier, null, null, false, {}) {}
        else -> Stepper(monthName(state.yearMonth, locale), modifier, R.string.rep_month_before, R.string.rep_month_after, state.yearMonth < YearMonth.from(state.today), { act.month(state.yearMonth.minusMonths(1)) }) { act.month(state.yearMonth.plusMonths(1)) }
    }
}

/** One step back or forward in time. */
@Composable
private fun Stepper(text: String, modifier: Modifier, @StringRes before: Int?, @StringRes after: Int?, more: Boolean, onBefore: () -> Unit, onAfter: () -> Unit) {
    Row(modifier.padding(horizontal = 8.dp).heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
        if (before != null) IconButton(onBefore) { Icon(painterResource(UiR.drawable.ic_chevron), stringResource(before), Modifier.size(24.dp).rotate(180f), tint = RegisterColors.Blue) }
        Text(text, Modifier.weight(1f).semantics { heading() }, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)
        if (after != null) IconButton(onAfter, enabled = more) { Icon(painterResource(UiR.drawable.ic_chevron), stringResource(after), Modifier.size(24.dp), tint = if (more) RegisterColors.Blue else RegisterColors.Rule) }
    }
}

private fun StatusCounts.of(s: AttendanceStatus) = when (s) {
    AttendanceStatus.PRESENT -> present
    AttendanceStatus.ABSENT -> absent
    AttendanceStatus.LATE -> late
    AttendanceStatus.LEAVE -> leave
}

@Composable
private fun DayReport(day: AttendanceDayStatus, onOpen: (SectionDayStatus) -> Unit, end: @Composable () -> Unit) {
    val left = day.sections.filter { it.counts == null }
    LazyColumn(Modifier.fillMaxSize()) {
        when {
            day.dayOff -> item { Hint(stringResource(R.string.rep_day_off), Modifier.padding(16.dp)) }
            day.sections.isEmpty() -> item { Hint(stringResource(R.string.rep_no_classes), Modifier.padding(16.dp)) }
        }
        // On a holiday the table is shown only when somebody took attendance all the same.
        if (day.sections.isEmpty() || day.dayOff && left.size == day.sections.size) {
            item { end() }
            return@LazyColumn
        }
        if (left.isNotEmpty() && !day.dayOff) item {
            Text(
                pluralStringResource(R.plurals.rep_left, left.size, left.size, left.joinToString(stringResource(R.string.rep_separator)) { it.label }),
                Modifier.fillMaxWidth().background(RegisterColors.LightAmber).padding(horizontal = 16.dp, vertical = 12.dp), color = RegisterColors.Amber, style = MaterialTheme.typography.bodyMedium,
            )
        }
        item {
            CountsRow(stringResource(R.string.rep_class), RegisterColors.Ground, null) { Text(stringResource(look(it).label), textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium) }
        }
        items(day.sections, key = { it.sectionId }) { s ->
            val c = s.counts
            if (c == null) {
                Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    Text(s.label, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                    Text(stringResource(R.string.rep_not_marked), color = RegisterColors.Amber, style = MaterialTheme.typography.labelMedium)
                }
                HorizontalDivider(color = RegisterColors.Rule)
            } else CountsRow(s.label, Color.White, { onOpen(s) }) { Number(c.of(it), it) }
        }
        val taken = day.sections.mapNotNull { it.counts }
        if (taken.size > 1) item { CountsRow(stringResource(R.string.rep_total), RegisterColors.LightBlue, null) { s -> Text("${taken.sumOf { it.of(s) }}", style = MaterialTheme.typography.titleSmall) } }
        item { end() }
    }
}

@Composable
private fun Number(n: Int, status: AttendanceStatus) {
    val quiet = n == 0 || status == AttendanceStatus.PRESENT
    Text("$n", color = if (n == 0) RegisterColors.Quiet else look(status).color, fontWeight = if (quiet) FontWeight.Normal else FontWeight.Bold, style = MaterialTheme.typography.bodyLarge)
}

@Composable
private fun CountsRow(title: String, ground: Color, onClick: (() -> Unit)?, cell: @Composable (AttendanceStatus) -> Unit) {
    Row(Modifier.fillMaxWidth().background(ground).then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier).heightIn(min = 48.dp).padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1.4f), style = MaterialTheme.typography.titleSmall)
        AttendanceStatus.entries.forEach { Box(Modifier.weight(1f), Alignment.Center) { cell(it) } }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** One or two letters that stand for a status in the month's table. */
@StringRes
private fun letter(s: AttendanceStatus) = when (s) {
    AttendanceStatus.PRESENT -> R.string.rep_letter_present
    AttendanceStatus.ABSENT -> R.string.rep_letter_absent
    AttendanceStatus.LATE -> R.string.rep_letter_late
    AttendanceStatus.LEAVE -> R.string.rep_letter_leave
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MonthReport(report: MonthlyReport, onStudent: (MonthlyReportRow) -> Unit, end: @Composable () -> Unit) {
    if (report.dates.isEmpty()) return Column {
        Hint(stringResource(R.string.rep_month_empty), Modifier.padding(16.dp))
        end()
    }
    val sideways = rememberScrollState()
    // The newest days are what people look for.
    LaunchedEffect(report.month, report.dates.size, sideways.maxValue) { sideways.scrollTo(sideways.maxValue) }
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val cell = 38.dp * scale
    Column(Modifier.fillMaxSize()) {
        FlowRow(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), Arrangement.spacedBy(14.dp)) {
            listOf(AttendanceStatus.ABSENT, AttendanceStatus.LATE, AttendanceStatus.LEAVE, AttendanceStatus.PRESENT).forEach { s ->
                Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(stringResource(letter(s)), color = look(s).color, style = MaterialTheme.typography.labelMedium)
                    Text(stringResource(look(s).label), style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        MonthLine(sideways, RegisterColors.Ground, Modifier.clearAndSetSemantics {}, stringResource(R.string.rep_name), "%") {
            report.dates.forEach { d -> Box(Modifier.width(cell), Alignment.Center) { Text("${LocalDate.parse(d).dayOfMonth}", style = MaterialTheme.typography.labelMedium) } }
        }
        LazyColumn(Modifier.weight(1f)) {
            items(report.rows, key = { it.studentId }) { row ->
                val spoken = listOf(row.name, row.percentage?.let(::wholePercent), "${stringResource(R.string.att_absent)} ${row.absent}", "${stringResource(R.string.att_late)} ${row.late}", "${stringResource(R.string.att_leave)} ${row.leave}").filterNotNull().joinToString(stringResource(R.string.rep_separator))
                val open = { onStudent(row) }
                MonthLine(
                    sideways, Color.White,
                    Modifier.clickable(onClick = open).clearAndSetSemantics { contentDescription = spoken; role = Role.Button; onClick { open(); true } },
                    listOfNotNull(row.rollNo?.let { "$it." }, row.name).joinToString(" "), row.percentage?.let { ltr(wholePercent(it)) } ?: "–",
                ) {
                    row.marks.forEach { s ->
                        val look = s?.let(::look)
                        val away = s != null && s != AttendanceStatus.PRESENT
                        Box(Modifier.width(cell).fillMaxHeight().background(if (away) look!!.ground else Color.Transparent), Alignment.Center) {
                            if (s != null) Text(stringResource(letter(s)), color = if (away) look!!.color else RegisterColors.ControlBorder, style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }
            if (report.rows.any { it.unmarked > 0 }) item { Hint(stringResource(R.string.rep_blank), Modifier.padding(16.dp)) }
            item { end() }
        }
    }
}

/** Name and percentage stay while the days move under them; all lines share [scroll]. */
@Composable
private fun MonthLine(scroll: ScrollState, ground: Color, modifier: Modifier, name: String, percent: String, days: @Composable () -> Unit) {
    Row(modifier.fillMaxWidth().background(ground).height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(128.dp).heightIn(min = 46.dp).padding(start = 12.dp, end = 6.dp, top = 4.dp, bottom = 4.dp), Alignment.CenterStart) { Text(name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium) }
        Text(percent, Modifier.widthIn(min = 44.dp).padding(end = 4.dp), textAlign = TextAlign.Center, maxLines = 1, style = MaterialTheme.typography.labelMedium)
        Box(Modifier.width(1.5.dp).fillMaxHeight().background(RegisterColors.MarginLine))
        Row(Modifier.weight(1f).fillMaxHeight().horizontalScroll(scroll), verticalAlignment = Alignment.CenterVertically) { days() }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
private fun StudentReport(state: ReportsState, report: StudentAttendanceReport, onMonth: (YearMonth) -> Unit, end: @Composable () -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        if (report.entries.isEmpty()) {
            Hint(stringResource(R.string.rep_student_empty), Modifier.padding(16.dp))
            end()
            return@Column
        }
        Row(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
            Sum(report.percentage?.let { ltr(wholePercent(it)) } ?: "–", stringResource(R.string.rep_attendance), RegisterColors.Ink, Modifier.weight(1.2f))
            listOf(AttendanceStatus.ABSENT to report.absent, AttendanceStatus.LATE to report.late, AttendanceStatus.LEAVE to report.leave).forEach { (s, n) ->
                Sum("$n", stringResource(look(s).label), look(s).color, Modifier.weight(1f))
            }
        }
        if (state.wholeSession) byMonth(report.entries).forEach { m ->
            HorizontalDivider(color = RegisterColors.Rule)
            Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { onMonth(m.month) }.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(monthName(m.month, locale), style = MaterialTheme.typography.titleMedium)
                    Hint(listOf(AttendanceStatus.ABSENT, AttendanceStatus.LATE, AttendanceStatus.LEAVE).map { "${stringResource(look(it).label)} ${m.count[it]}" }.joinToString(stringResource(R.string.rep_separator)))
                }
                Text(m.percentage?.let { ltr(wholePercent(it)) } ?: "–", style = MaterialTheme.typography.titleMedium)
                Icon(painterResource(UiR.drawable.ic_chevron), contentDescription = null, Modifier.size(20.dp), tint = RegisterColors.Quiet)
            }
        } else MonthCalendar(state.yearMonth, report.entries.associate { LocalDate.parse(it.date) to it.status }, state.weeklyOff)
        Hint(stringResource(R.string.rep_leave_free), Modifier.padding(16.dp))
        end()
    }
}

@Composable
private fun Sum(value: String, label: String, color: Color, modifier: Modifier) = Column(modifier.semantics(mergeDescendants = true) {}) {
    Text(value, color = color, style = MaterialTheme.typography.headlineMedium)
    Text(label, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun MonthCalendar(month: YearMonth, marks: Map<LocalDate, AttendanceStatus>, off: Set<DayOfWeek>) {
    val locale = LocalConfiguration.current.locales[0]
    // A holiday has no column, unless attendance was taken on one (the school may have changed its holiday).
    val week = DayOfWeek.entries.filter { it !in off || marks.keys.any { d -> d.dayOfWeek == it } }
    val days = (1..month.lengthOfMonth()).map(month::atDay).filter { it.dayOfWeek in week }
    val cells = List(week.indexOf(days.first().dayOfWeek)) { null } + days
    Column(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(6.dp)) {
        Row(Modifier.clearAndSetSemantics {}, Arrangement.spacedBy(6.dp)) {
            week.forEach { Text(it.getDisplayName(TextStyle.SHORT, locale), Modifier.weight(1f), color = RegisterColors.Quiet, textAlign = TextAlign.Center, maxLines = 1, style = MaterialTheme.typography.labelSmall) }
        }
        cells.chunked(week.size).forEach { line ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                line.forEach { d -> if (d == null) Spacer(Modifier.weight(1f)) else DayBox(d, marks[d], Modifier.weight(1f)) }
                repeat(week.size - line.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun DayBox(date: LocalDate, status: AttendanceStatus?, modifier: Modifier) {
    val away = status != null && status != AttendanceStatus.PRESENT
    val spoken = SchoolTime.shortDate(date, LocalConfiguration.current.locales[0]) + (status?.let { " " + stringResource(look(it).label) } ?: "")
    val ground = if (away) look(status!!).ground else if (status != null) RegisterColors.Ground else Color.Transparent
    Column(modifier.heightIn(min = 50.dp).background(ground, MaterialTheme.shapes.small).clearAndSetSemantics { contentDescription = spoken }, Arrangement.Center, Alignment.CenterHorizontally) {
        val color = if (away) look(status!!).color else if (status != null) RegisterColors.Ink else RegisterColors.Quiet
        Text("${date.dayOfMonth}", color = color, style = if (away) MaterialTheme.typography.titleSmall else MaterialTheme.typography.bodyMedium)
        if (away) Text(stringResource(look(status!!).label), color = color, maxLines = 1, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
private fun ChoosePanel(state: ReportsState, act: ReportsActions) = BottomPanel({ act.choose(false) }) {
    PanelTitle(stringResource(if (state.kind == ReportKind.MONTH) R.string.att_choose else R.string.rep_choose))
    if (state.sections.size > 1 || state.kind == ReportKind.MONTH) ChoiceGrid(state.sections, { it.sectionId == state.section?.sectionId }, { it.label }, onChoose = act.section)
    if (state.kind == ReportKind.STUDENT && state.section != null) {
        Problem(state.message)
        when {
            state.pupils == null -> if (state.message == null) Hint(stringResource(R.string.rep_loading))
            state.pupils.isEmpty() -> Hint(stringResource(R.string.att_empty))
            else -> Column {
                state.pupils.forEach { p ->
                    Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { act.pupil(p) }.heightIn(min = 50.dp), verticalAlignment = Alignment.CenterVertically) { Text(p.name, style = MaterialTheme.typography.titleMedium) }
                    HorizontalDivider(color = RegisterColors.Rule)
                }
            }
        }
    }
    CancelButton { act.choose(false) }
}

/** The names behind the numbers of one class on one day. */
@Composable
private fun NamesPanel(state: ReportsState, section: SectionDayStatus, act: ReportsActions) = BottomPanel({ act.open(null) }) {
    val names = state.names
    PanelTitle("${section.label}, ${SchoolTime.shortDate(state.date, LocalConfiguration.current.locales[0])}")
    Problem(state.message)
    if (names == null) {
        if (state.message == null) Hint(stringResource(R.string.rep_loading))
    } else {
        val away = listOf(AttendanceStatus.ABSENT, AttendanceStatus.LATE, AttendanceStatus.LEAVE).associateWith { s -> names.entries.filter { it.status == s } }.filterValues { it.isNotEmpty() }
        if (away.isEmpty()) Text(stringResource(R.string.rep_all_present), style = MaterialTheme.typography.bodyLarge)
        away.forEach { (s, list) ->
            Column {
                Text("${stringResource(look(s).label)} (${list.size})", Modifier.semantics { heading() }, color = look(s).color, style = MaterialTheme.typography.titleSmall)
                list.forEach { e -> Text(e.studentName, style = MaterialTheme.typography.bodyLarge) }
            }
        }
        if (names.counts.unmarked > 0) Hint(pluralStringResource(R.plurals.rep_unmarked, names.counts.unmarked, names.counts.unmarked))
    }
    SecondaryButton(stringResource(R.string.att_close), { act.open(null) }, Modifier.fillMaxWidth())
}
