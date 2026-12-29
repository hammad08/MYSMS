package com.school.sms.feature.exams

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.Outcome
import com.school.sms.core.network.api.PublicationStatus
import com.school.sms.core.network.api.PublicationStatusStatus
import com.school.sms.core.network.api.SectionResult
import com.school.sms.core.network.api.StudentResult
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ErrorState
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.R as UiR
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import java.math.BigDecimal
import java.time.Instant
import java.time.format.DateTimeFormatter

class ResultsActions(
    val student: (String) -> Unit, val pdf: () -> Unit, val lock: (then: () -> Unit) -> Unit, val unlock: (reason: String, then: () -> Unit) -> Unit, val clear: () -> Unit, val retry: () -> Unit,
    /** Null for a teacher whom no admin allowed to send results. */
    val send: (() -> Unit)?,
    /** False until WhatsApp is connected: the button is there, but grey. */
    val sendingOn: Boolean = true,
)

internal val StudentResult.label get() = sectionLabel(student.className, student.sectionName)

/** "84.00% A", or that the student fails, or that marks are missing. */
@Composable
private fun verdict(percentage: String?, outcome: Outcome?, grade: String?): String =
    if (percentage == null) stringResource(R.string.result_missing) else ltr("$percentage%") + " " + if (outcome == Outcome.FAIL) stringResource(R.string.result_fail) else ltr(grade.orEmpty())

private fun tone(outcome: Outcome?) = when (outcome) {
    Outcome.PASS -> RegisterColors.Ink
    Outcome.FAIL -> RegisterColors.Red
    null -> RegisterColors.Amber
}

@Composable
fun ResultsScreen(state: PageState<SectionResult>, admin: Boolean, act: ResultsActions, waiting: Int = 0, locking: Boolean = false, onBack: () -> Unit) {
    var asking by remember { mutableStateOf(false) }
    val data = state.data
    val failure = state.failure
    val room = data?.students?.firstOrNull()?.label
    val low = LocalConfiguration.current.run { screenWidthDp > screenHeightDp || screenHeightDp / fontScale < 700 }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        SchoolTopAppBar(stringResource(R.string.results_title), onNavigateBack = onBack, subtitle = if (room == null) " " else room + stringResource(R.string.exams_separator) + termName(data.termNo))
        PageBody {
            when {
                data == null && failure != null -> ErrorState(messageText(failure), onRetry = act.retry)
                data == null -> LoadingState()
                data.students.isEmpty() -> Hint(stringResource(R.string.exams_no_students), Modifier.padding(16.dp))
                else -> {
                    val end: @Composable () -> Unit = {
                        if (waiting > 0) WaitingMarks(waiting)
                        if (locking) Band(stringResource(R.string.results_lock_waits), RegisterColors.LightAmber, RegisterColors.Amber) else Band(lockText(data.publication), RegisterColors.Ground)
                        if (admin || act.send != null) {
                            HorizontalDivider(color = RegisterColors.Rule)
                            Column(Modifier.navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp), Arrangement.spacedBy(8.dp)) {
                                if (!asking) Problem(state.message)
                                act.send?.let { send -> PrimaryButton(stringResource(R.string.results_send).let { if (act.sendingOn) it else stringResource(UiR.string.ui_soon_button, it) }, send, Modifier.fillMaxWidth(), enabled = act.sendingOn && data.complete && !state.busy) }
                                if (admin) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    SecondaryButton(stringResource(R.string.results_pdf), act.pdf, Modifier.weight(1f), enabled = data.complete && !state.busy)
                                    val locked = data.publication.status == PublicationStatusStatus.PUBLISHED
                                    SecondaryButton(stringResource(if (locked) R.string.results_unlock else R.string.results_lock), { act.clear(); asking = true }, Modifier.weight(1f), enabled = (locked || data.complete && !locking) && !state.busy)
                                }
                            }
                        } else Box(Modifier.navigationBarsPadding())
                    }
                    ClassTable(data, act.student, Modifier.weight(1f)) { if (low) end() }
                    if (!low) end()
                }
            }
        }
    }
    if (asking && data != null) LockPanel(state, data, room.orEmpty(), act) { asking = false }
}

/** The numbers may still change: the school has not seen all of these marks. */
@Composable
private fun WaitingMarks(n: Int) = Band(pluralStringResource(R.plurals.results_waiting, n, n), RegisterColors.LightAmber, RegisterColors.Amber)

@Composable
private fun lockText(p: PublicationStatus): String {
    val locale = LocalConfiguration.current.locales[0]
    return when {
        p.status != PublicationStatusStatus.PUBLISHED -> stringResource(R.string.results_open)
        p.publishedAt == null -> stringResource(R.string.results_locked)
        else -> stringResource(R.string.results_locked_on, SchoolTime.today(Instant.parse(p.publishedAt)).format(DateTimeFormatter.ofPattern("d MMMM", locale)))
    }
}

/** The server takes no shorter reason. */
private const val REASON_LENGTH = 3

@Composable
private fun LockPanel(state: PageState<SectionResult>, data: SectionResult, room: String, act: ResultsActions, onClose: () -> Unit) = BottomPanel(onClose) {
    val locked = remember { data.publication.status == PublicationStatusStatus.PUBLISHED }
    var reason by remember { mutableStateOf("") }
    var checked by remember { mutableStateOf(false) }
    val short = reason.trim().length < REASON_LENGTH
    PanelTitle(stringResource(if (locked) R.string.results_unlock_title else R.string.results_lock_title, termName(data.termNo), room))
    Text(stringResource(if (locked && data.termNo == 3) R.string.results_unlock_text_3 else if (locked) R.string.results_unlock_text else if (data.termNo == 3) R.string.results_lock_text_3 else R.string.results_lock_text), style = MaterialTheme.typography.bodyLarge)
    if (locked) {
        SchoolTextField(reason, { reason = it.take(200) }, stringResource(R.string.results_reason), error = if (checked && short) stringResource(R.string.results_reason_short, REASON_LENGTH) else null)
        Hint(stringResource(R.string.results_unlock_log))
    }
    Problem(state.message)
    if (locked) PrimaryButton(stringResource(R.string.results_unlock), { checked = true; if (!short) act.unlock(reason, onClose) }, Modifier.fillMaxWidth(), loading = state.busy)
    else PrimaryButton(stringResource(R.string.results_lock), { act.lock(onClose) }, Modifier.fillMaxWidth(), loading = state.busy)
    SecondaryButton(stringResource(if (locked) R.string.results_keep else com.school.sms.core.ui.R.string.ui_cancel), onClose, Modifier.fillMaxWidth())
}

@Composable
private fun ClassTable(data: SectionResult, onStudent: (String) -> Unit, modifier: Modifier, end: @Composable () -> Unit) {
    val counts = Counts(data.students)
    val scroll = rememberScrollState()
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val wide = 112.dp * scale
    val cell = 92.dp * scale
    val three = data.termNo == 3
    LazyColumn(modifier) {
        item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
                Sum(counts.pass, stringResource(R.string.result_pass), RegisterColors.Ink, Modifier.weight(1f))
                Sum(counts.fail, stringResource(R.string.result_fail), RegisterColors.Red, Modifier.weight(1f))
                Sum(counts.missing, stringResource(R.string.result_missing), RegisterColors.Amber, Modifier.weight(1f))
            }
            HorizontalDivider(color = RegisterColors.Rule)
            TableLine(scroll, RegisterColors.Ground, Modifier.clearAndSetSemantics {}, stringResource(R.string.results_name)) {
                Head(stringResource(R.string.results_result), wide)
                data.students.first().subjects.forEach { Head(it.subject, cell) }
                Head(stringResource(R.string.result_total), cell)
                if (three) Head(stringResource(R.string.results_term3), wide)
            }
        }
        items(data.students, key = { it.student.id }) { r ->
            val open = { onStudent(r.student.id) }
            val result = if (r.complete) verdict(r.finalPercentage, r.finalOutcome, r.finalGrade) else stringResource(R.string.result_missing)
            val spoken = "${r.student.name} $result"
            TableLine(
                scroll, Color.White, Modifier.clickable(onClick = open).clearAndSetSemantics { contentDescription = spoken; role = Role.Button; onClick { open(); true } },
                r.student.name, r.student.rollNo,
            ) {
                Value(result, wide, if (r.complete) tone(r.finalOutcome) else RegisterColors.Amber, true)
                r.subjects.forEach { s -> Value(if (s.isAbsent) stringResource(R.string.marks_absent) else s.obtained?.let(::plain).orEmpty(), cell, if (s.passed == false) RegisterColors.Red else RegisterColors.Ink, s.passed == false) }
                Value(if (r.percentage == null) "" else plain(r.totalObtained), cell, RegisterColors.Ink, true)
                if (three) Value(if (r.percentage == null) "" else verdict(r.percentage, r.outcome, r.overallGrade), wide, tone(r.outcome), false)
            }
        }
        item { end() }
    }
}

@Composable
private fun Sum(n: Int, label: String, color: Color, modifier: Modifier) = Column(modifier.semantics(mergeDescendants = true) {}) {
    Text("$n", color = color, style = MaterialTheme.typography.headlineLarge)
    Text(label, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun Head(text: String, width: Dp) = Text(text, Modifier.width(width).padding(horizontal = 4.dp), textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)

@Composable
private fun Value(text: String, width: Dp, color: Color, bold: Boolean) =
    Text(text, Modifier.width(width).padding(horizontal = 4.dp), color = color, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)

/** The name stays while the numbers move beside it; all lines share [scroll]. */
@Composable
private fun TableLine(scroll: ScrollState, ground: Color, modifier: Modifier, name: String, roll: Int? = null, values: @Composable () -> Unit) {
    Row(modifier.fillMaxWidth().background(ground).height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.width(136.dp).heightIn(min = 48.dp).padding(start = 12.dp, end = 6.dp, top = 4.dp, bottom = 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            if (roll != null) Text("$roll", color = RegisterColors.Quiet, style = MaterialTheme.typography.labelMedium)
            Text(name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
        }
        Box(Modifier.width(1.5.dp).fillMaxHeight().background(RegisterColors.MarginLine))
        Row(Modifier.weight(1f).horizontalScroll(scroll), verticalAlignment = Alignment.CenterVertically) { values() }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

// -------------------------------------------------------------------- one student

@Composable
fun StudentResultScreen(state: PageState<List<StudentResult>>, first: Int, admin: Boolean, onPdf: (Int) -> Unit, onBack: () -> Unit, onRetry: () -> Unit, waiting: Int = 0) {
    var term by rememberSaveable { mutableIntStateOf(first) }
    val student = state.data?.first()?.student
    val result = state.data?.find { it.termNo == term }
    val subtitle = state.data?.first()?.let { r -> student!!.rollNo?.let { stringResource(R.string.result_roll, r.label, it) } ?: r.label }
    FormPage(
        student?.name ?: " ", state, onBack, onRetry, subtitle = subtitle ?: " ",
        footer = if (!admin || result?.complete != true) null else ({ PrimaryButton(stringResource(R.string.result_pdf), { onPdf(term) }, Modifier.fillMaxWidth(), loading = state.busy) }),
    ) {
        TermChoice(term) { term = it }
        val r = result ?: return@FormPage
        if (waiting > 0) WaitingMarks(waiting)
        if (r.complete) Headline(r) else Band(stringResource(R.string.result_missing_in, r.missingSubjects.joinToString(stringResource(R.string.exams_separator))), RegisterColors.LightAmber, RegisterColors.Amber)
        if (r.cumulative == null) TermTable(r) else AllTermsTable(r)
    }
}

@Composable
private fun Headline(r: StudentResult) {
    val three = r.cumulative
    fun sum(of: List<String?>) = plain(of.fold(BigDecimal.ZERO) { a, n -> a + (n?.toBigDecimal() ?: BigDecimal.ZERO) })
    val passed = r.finalOutcome == Outcome.PASS
    Row(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f)) {
            Text(ltr("${r.finalPercentage}%"), style = MaterialTheme.typography.displaySmall)
            Hint(if (three == null) stringResource(R.string.result_marks_of, plain(r.totalObtained), plain(r.totalMax)) else stringResource(R.string.result_all_terms, sum(three.map { it.obtainedTotal }), sum(three.map { it.maxTotal })))
            if (three != null && r.percentage != null) Hint(stringResource(R.string.result_term3_only, verdict(r.percentage, r.outcome, r.overallGrade)))
        }
        Column(horizontalAlignment = Alignment.End) {
            Text(if (passed) ltr(r.finalGrade.orEmpty()) else stringResource(R.string.result_fail), color = tone(r.finalOutcome), style = MaterialTheme.typography.displaySmall)
            if (passed) Hint(stringResource(R.string.result_pass))
        }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** One line: the subject, then values with their share of the width. Red for a subject that is failed. */
private class Entry(val name: String, val values: List<String>, val failed: Boolean = false, val total: Boolean = false)

@Composable
private fun TermTable(r: StudentResult) = Table(
    listOf(R.string.result_out, R.string.result_marks, null, R.string.grade_one).map { it?.let { id -> stringResource(id) } ?: "%" }, listOf(52, 66, 76, 58),
    r.subjects.map { s ->
        Entry(s.subject, listOf(plain(s.max), if (s.isAbsent) stringResource(R.string.marks_absent) else s.obtained?.let(::plain) ?: "–", s.percentage ?: "–", s.grade?.let(::ltr) ?: "–"), s.passed == false)
    } + if (r.percentage == null) emptyList() else listOf(Entry(stringResource(R.string.result_total), listOf(plain(r.totalMax), plain(r.totalObtained), r.percentage!!, r.overallGrade?.let(::ltr) ?: "–"), total = true)),
)

@Composable
private fun AllTermsTable(r: StudentResult) {
    val subjects = r.cumulative.orEmpty()
    fun sum(of: List<String?>) = if (of.any { it == null }) "–" else plain(of.fold(BigDecimal.ZERO) { a, n -> a + n!!.toBigDecimal() })
    Table(
        listOf(R.string.result_t1, R.string.result_t2, R.string.result_t3, R.string.result_all, null, R.string.grade_one).map { it?.let { id -> stringResource(id) } ?: "%" }, listOf(38, 38, 40, 46, 48, 52),
        subjects.map { s -> Entry(s.subject, s.termObtained.mapIndexed { t, n -> if (s.termAbsent[t]) stringResource(R.string.result_abs) else n?.let(::plain) ?: "–" } + listOf(s.obtainedTotal?.let(::plain) ?: "–", s.percentage ?: "–", s.grade?.let(::ltr) ?: "–"), s.passed == false) } +
            if (!r.complete) emptyList() else listOf(
                Entry(stringResource(R.string.result_total), TERMS.indices.map { t -> sum(subjects.map { it.termObtained[t] }) } + listOf(sum(subjects.map { it.obtainedTotal }), r.cumulativePercentage!!, r.cumulativeGrade?.let(::ltr) ?: "–"), total = true),
            ),
    )
    if (subjects.any { true in it.termAbsent }) Hint(stringResource(R.string.result_abs_note), Modifier.padding(start = 16.dp, top = 16.dp, end = 16.dp))
    // Only when all subjects have the same maximum can one sentence say it.
    val out = TERMS.indices.map { t -> subjects.map { it.termMax[t]?.let(::plain) }.distinct().singleOrNull()?.takeIf { it != "0" } }
    if (out.none { it == null }) Hint(stringResource(R.string.result_terms_out_of, out[0]!!, out[1]!!, out[2]!!), Modifier.padding(16.dp))
}

/** Fills the width; with large letters or a small phone the numbers move sideways beside the subject instead of breaking. */
@Composable
private fun Table(heads: List<String>, widths: List<Int>, rows: List<Entry>) = BoxWithConstraints(Modifier.fillMaxWidth()) {
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val values = widths.map { it.dp * scale }
    val needed = values.fold(120.dp * scale) { a, w -> a + w }
    val spare = (maxWidth - needed).coerceAtLeast(0.dp)
    val name = 120.dp * scale + spare / 3
    val more = spare * 2 / 3 / widths.size
    val scroll = rememberScrollState()
    Column {
        @Composable
        fun line(first: String, cells: List<String>, ground: Color, color: Color, bold: Boolean, height: Dp) {
            Row(Modifier.fillMaxWidth().background(ground).heightIn(min = height).semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically) {
                Text(first, Modifier.width(name).padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), style = MaterialTheme.typography.titleSmall)
                Row(Modifier.weight(1f).horizontalScroll(scroll), verticalAlignment = Alignment.CenterVertically) {
                    cells.forEachIndexed { i, c -> Text(c, Modifier.width(values[i] + more), color = color, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium) }
                }
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
        line(stringResource(R.string.result_subject), heads, RegisterColors.Ground, RegisterColors.Ink, true, 44.dp)
        rows.forEach { line(it.name, it.values, if (it.total) RegisterColors.LightBlue else Color.White, if (it.failed) RegisterColors.Red else RegisterColors.Ink, it.total, 52.dp) }
    }
}
