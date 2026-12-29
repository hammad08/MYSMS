package com.school.sms.feature.exams

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.GradeBand
import com.school.sms.core.network.api.PublicationStatusStatus
import com.school.sms.core.network.api.Section
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.HeaderChoice
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.ConfirmPanel
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageRow
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import com.school.sms.core.ui.R as UiR

class ExamsActions(
    val room: (Section) -> Unit, val term: (Int) -> Unit, val marks: (classSubjectId: String) -> Unit, val maxMarks: () -> Unit, val results: () -> Unit, val retry: () -> Unit,
)

internal fun ltr(text: String) = "\u2066$text\u2069"

@Composable
internal fun termName(term: Int) = stringResource(R.string.exams_term, term)

@Composable
internal fun TermChoice(chosen: Int?, onChoose: (Int) -> Unit) = Column(Modifier.fillMaxWidth().background(RegisterColors.Ground)) {
    Box(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) { ChoiceGrid(TERMS, { it == chosen }, { termName(it) }, onChoose = onChoose) }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** A line across the screen that says how things are. */
@Composable
internal fun Band(text: String, ground: Color = RegisterColors.LightBlue, color: Color = RegisterColors.Ink, modifier: Modifier = Modifier) =
    Text(text, modifier.fillMaxWidth().background(ground).padding(horizontal = 16.dp, vertical = 12.dp), color = color, style = MaterialTheme.typography.bodyMedium)

@Composable
fun ExamsScreen(state: ExamsState, admin: Boolean, act: ExamsActions, onBack: () -> Unit) {
    var choosing by remember { mutableStateOf(false) }
    val rooms = state.rooms
    FormPage(
        stringResource(if (admin) R.string.exams_title else R.string.exams_title_teacher), PageState(state.takeIf { rooms != null }, failure = state.failure), onBack, act.retry, subtitle = state.term?.takeIf { state.room != null }?.let { termName(it) } ?: " ",
        actions = { if (!rooms.isNullOrEmpty()) HeaderChoice(state.room?.label ?: stringResource(R.string.exams_choose_class), stringResource(R.string.exams_choose_class), Modifier.padding(end = 12.dp)) { choosing = true } },
        footer = if (state.sheet == null || state.sheet.students.isEmpty() || state.sheet.subjects.isEmpty()) null else ({ PrimaryButton(stringResource(R.string.exams_results), act.results, Modifier.fillMaxWidth()) }),
    ) {
        if (state.room == null) {
            if (rooms!!.isEmpty()) Hint(stringResource(if (admin) R.string.exams_no_classes_admin else R.string.exams_no_classes), Modifier.padding(16.dp))
            else Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
                Hint(stringResource(R.string.exams_choose))
                ChoiceGrid(rooms, { false }, { it.label }, onChoose = act.room)
            }
            return@FormPage
        }
        if (state.term != null) TermChoice(state.term, act.term)
        val sheet = state.sheet
        when {
            sheet == null && state.failure != null -> Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
                Problem(state.failure)
                SecondaryButton(stringResource(UiR.string.ui_try_again), act.retry, Modifier.fillMaxWidth())
            }
            sheet == null -> Hint(stringResource(R.string.exams_loading), Modifier.padding(16.dp))
            sheet.students.isEmpty() -> Hint(stringResource(R.string.exams_no_students), Modifier.padding(16.dp))
            sheet.subjects.isEmpty() -> Hint(stringResource(R.string.exams_no_subjects), Modifier.padding(16.dp))
            else -> {
                val status = state.status
                val done = sheet.entries.groupingBy { it.classSubjectId }.eachCount()
                val left = if (status == null) sheet.remaining else status.totalCells - status.enteredCells
                when {
                    status?.publication?.status == PublicationStatusStatus.PUBLISHED -> Band(stringResource(R.string.exams_locked))
                    left > 0 -> Band(pluralStringResource(R.plurals.exams_left, left, left))
                    // The school does not know yet of students who were added on this phone.
                    status?.complete == true && sheet.subjects.all { (done[it.classSubjectId] ?: 0) >= sheet.students.size } -> Band(stringResource(R.string.exams_all_in), RegisterColors.LightGreen, RegisterColors.Green)
                }
                sheet.subjects.forEach { s ->
                    val n = done[s.classSubjectId] ?: 0
                    PageRow(s.name, s.maxMarks?.let { stringResource(R.string.exams_out_of, plain(it)) } ?: stringResource(R.string.exams_unset), alert = s.maxMarks == null, onClick = { act.marks(s.classSubjectId) }) {
                        Progress(n, sheet.students.size)
                    }
                }
            }
        }
        if (admin && sheet != null) PageRow(stringResource(R.string.exams_max), stringResource(R.string.exams_max_detail), onClick = act.maxMarks)
    }
    if (choosing) BottomPanel({ choosing = false }) {
        PanelTitle(stringResource(R.string.exams_choose_class))
        ChoiceGrid(rooms.orEmpty(), { it.id == state.room?.id }, { it.label }) { choosing = false; act.room(it) }
        CancelButton { choosing = false }
    }
}

@Composable
private fun Progress(done: Int, of: Int) = Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        val all = done == of
        Text(if (all) stringResource(R.string.exams_done) else stringResource(R.string.exams_of, done, of), color = if (all) RegisterColors.Ink else RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)
        Box(Modifier.width(96.dp).height(6.dp).background(RegisterColors.Rule, MaterialTheme.shapes.extraSmall)) {
            Box(Modifier.fillMaxWidth(done.toFloat() / of).fillMaxHeight().background(RegisterColors.Blue, MaterialTheme.shapes.extraSmall))
        }
    }
    Icon(painterResource(UiR.drawable.ic_chevron), contentDescription = null, Modifier.size(20.dp), tint = RegisterColors.Quiet)
}

/** A box for a short number inside a table. */
@Composable
private fun NumberBox(value: String, label: String, wrong: Boolean, modifier: Modifier = Modifier, onChange: (String) -> Unit) = BasicTextField(
    value, { text -> typedNumber(text, 4)?.let(onChange) },
    modifier.heightIn(min = 48.dp).semantics { contentDescription = label },
    singleLine = true,
    textStyle = MaterialTheme.typography.titleMedium.copy(color = RegisterColors.Ink, textAlign = TextAlign.Center, textDirection = TextDirection.Ltr),
    cursorBrush = SolidColor(RegisterColors.Blue),
    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
) { field ->
    val border = if (wrong) BorderStroke(2.5.dp, RegisterColors.Red) else BorderStroke(1.5.dp, RegisterColors.ControlBorder)
    Box(Modifier.background(Color.White, MaterialTheme.shapes.small).border(border, MaterialTheme.shapes.small).padding(horizontal = 4.dp), Alignment.Center) { field() }
}

@Composable
private fun TableHead(first: String, others: List<String>) {
    Row(Modifier.fillMaxWidth().background(RegisterColors.Ground).heightIn(min = 44.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Text(first, Modifier.weight(1.4f), style = MaterialTheme.typography.titleSmall)
        others.forEach { Text(it, Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleSmall) }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
fun MaxMarksScreen(state: PageState<MaxMarks>, refused: Cell?, onSave: (List<Pair<Cell, String>>) -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    var typed by remember { mutableStateOf(emptyMap<Cell, String>()) }
    var tried by remember { mutableStateOf(false) }
    val changes = state.data?.changes(typed).orEmpty()
    FormPage(
        stringResource(R.string.exams_max), state, onBack, onRetry, subtitle = state.data?.let { stringResource(R.string.max_class, ltr(it.className)) } ?: " ", unsaved = changes.isNotEmpty(),
        footer = { data ->
            val wrong = data.wrong(typed)
            if (tried && wrong.isNotEmpty()) Problem(R.string.max_wrong)
            PrimaryButton(stringResource(R.string.max_save), { tried = true; if (wrong.isEmpty()) onSave(changes) }, Modifier.fillMaxWidth(), enabled = changes.isNotEmpty(), loading = state.busy)
        },
    ) { data ->
        if (data.subjects.isEmpty()) return@FormPage Hint(stringResource(R.string.exams_no_subjects), Modifier.padding(16.dp))
        val wrong = if (tried) data.wrong(typed) else emptySet()
        TableHead(stringResource(R.string.result_subject), TERMS.map { termName(it) })
        data.subjects.forEach { s ->
            Row(Modifier.heightIn(min = 62.dp).padding(horizontal = 16.dp, vertical = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Text(s.subjectName, Modifier.weight(1.4f), style = MaterialTheme.typography.titleSmall)
                TERMS.forEach { t ->
                    val cell = Cell(s.id, t)
                    NumberBox(typed[cell] ?: data.saved[cell].orEmpty(), "${s.subjectName} ${termName(t)}", cell in wrong || cell == refused && state.message != null, Modifier.weight(1f)) { typed = typed + (cell to it) }
                }
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
    }
}

@Composable
fun GradingScreen(state: PageState<Grading>, onSave: (Int) -> Unit, onLimits: () -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    var chosen by remember { mutableStateOf<Int?>(null) }
    val saved = state.data?.scheme?.passMark
    val percent = chosen ?: saved
    // Limits a school typed itself belong to its pass mark: with another one the standard limits take their place.
    val ownLimits = state.data?.run { presets.find { it.passMark == saved }?.bands?.map { it.grade to plain(it.minPct) } != scheme.bands.map { it.grade to plain(it.minPct) } } == true
    var asking by remember { mutableStateOf(false) }
    FormPage(
        stringResource(R.string.grade_title), state, onBack, onRetry, subtitle = stringResource(R.string.grade_subtitle), unsaved = percent != saved,
        footer = if (state.data?.scheme?.frozen == true) null else ({ PrimaryButton(stringResource(R.string.grade_save), { if (ownLimits) asking = true else percent?.let(onSave) }, Modifier.fillMaxWidth(), enabled = percent != saved, loading = state.busy) }),
    ) { data ->
        val frozen = data.scheme.frozen
        if (frozen) Band(stringResource(R.string.grade_locked), RegisterColors.LightAmber, RegisterColors.Amber)
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.grade_passes_with), style = MaterialTheme.typography.titleSmall)
            ChoiceGrid(data.presets.map { it.passMark }, { it == percent }, { ltr("$it%") }, enabled = !frozen) { chosen = it }
        }
        Heading(stringResource(R.string.grade_grades))
        val bands = if (percent == saved) data.scheme.bands else data.presets.first { it.passMark == percent }.bands
        bands.forEach { b ->
            Row(Modifier.fillMaxWidth().heightIn(min = 50.dp).padding(horizontal = 16.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Text(ltr(b.grade), style = MaterialTheme.typography.titleMedium)
                val lowest = b.minPct.toBigDecimal().signum() == 0
                Text(if (lowest && b.isFail) stringResource(R.string.grade_below, (b.maxPct.toBigDecimal().toInt() + 1)) else stringResource(R.string.grade_from, plain(b.minPct)), color = if (b.isFail) RegisterColors.Red else RegisterColors.Ink, style = MaterialTheme.typography.bodyMedium)
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
        if (!frozen && percent == saved) PageRow(stringResource(R.string.grade_limits_change), stringResource(R.string.grade_limits_detail), onClick = onLimits)
        Hint(stringResource(R.string.grade_absent), Modifier.padding(16.dp))
    }
    if (asking && percent != null && percent != saved) {
        ConfirmPanel(stringResource(R.string.grade_replace_title), stringResource(R.string.grade_replace_text, saved!!), stringResource(R.string.grade_replace_do), state.busy, null, { asking = false; onSave(percent) }) { asking = false }
    }
}

/** Only where a grade starts can be typed; it ends just below the one above. The pass mark itself is chosen on the screen before. */
@Composable
fun GradeLimitsScreen(state: PageState<Grading>, onSave: (List<GradeBand>) -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    var typed by remember { mutableStateOf<List<String>?>(null) }
    var tried by remember { mutableStateOf(false) }
    val scheme = state.data?.scheme
    val saved = scheme?.bands?.map { plain(it.minPct) }.orEmpty()
    val limits = typed ?: saved
    val bands = scheme?.let { bandsFrom(it.bands, limits.ifEmpty { return@let null }, it.passMark) }
    FormPage(
        stringResource(R.string.grade_limits), state, onBack, onRetry, subtitle = scheme?.let { stringResource(R.string.grade_pass_is, it.passMark) } ?: " ", unsaved = limits != saved,
        footer = { data ->
            if (tried && bands == null) Problem(if (limits.any { (it.toBigDecimalOrNull() ?: HUNDRED) > HUNDRED }) R.string.grade_limits_above else R.string.grade_limits_wrong)
            PrimaryButton(stringResource(R.string.grade_limits_save), { tried = true; bands?.let(onSave) }, Modifier.fillMaxWidth(), enabled = limits != saved && !data.scheme.frozen, loading = state.busy)
            val standard = data.presets.first { it.passMark == data.scheme.passMark }.bands
            // A school's own list of grades may be longer or shorter than the standard one.
            if (standard.map { plain(it.minPct) } != limits && standard.map { it.grade } == data.scheme.bands.map { it.grade }) {
                SecondaryButton(stringResource(R.string.grade_limits_standard), { typed = standard.map { plain(it.minPct) } }, Modifier.fillMaxWidth(), enabled = !state.busy && !data.scheme.frozen)
            }
        },
    ) { data ->
        if (data.scheme.frozen) Band(stringResource(R.string.grade_locked), RegisterColors.LightAmber, RegisterColors.Amber)
        TableHead(stringResource(R.string.grade_one), listOf(stringResource(R.string.grade_start), stringResource(R.string.grade_to)))
        val pass = "${data.scheme.passMark}"
        data.scheme.bands.forEachIndexed { i, b ->
            val above = if (i == 0) null else limits[i - 1].toBigDecimalOrNull()
            Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(horizontal = 16.dp, vertical = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Text(ltr(b.grade), Modifier.weight(1.4f), style = MaterialTheme.typography.titleMedium)
                val fixed = saved[i] == pass || i == data.scheme.bands.lastIndex
                if (fixed || data.scheme.frozen) Text(limits[i], Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)
                else {
                    val own = limits[i].toBigDecimalOrNull()
                    val wrong = tried && (own == null || (above ?: "100.01".toBigDecimal()) <= own || limits[i + 1].toBigDecimalOrNull()?.let { it >= own } == true)
                    NumberBox(limits[i], stringResource(R.string.grade_limit_of, b.grade), wrong, Modifier.weight(1f)) { typed = limits.toMutableList().also { l -> l[i] = it } }
                }
                Text(if (i == 0) "100" else above?.let { plain(it - "0.01".toBigDecimal()) } ?: "–", Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
        Hint(stringResource(R.string.grade_limits_fixed), Modifier.padding(16.dp))
    }
}
