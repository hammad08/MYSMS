package com.school.sms.feature.diary

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.text.KeyboardOptions
import com.school.sms.core.database.DiaryChange
import com.school.sms.core.database.mine
import com.school.sms.core.database.theirHomework
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SendAccepted
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.ErrorState
import com.school.sms.core.ui.components.HeaderChoice
import com.school.sms.core.ui.components.HomeworkProblem
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PickDate
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.besideCutout
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.notRunningText
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.ConfirmPanel
import com.school.sms.core.ui.page.DangerButton
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import com.school.sms.core.ui.R as UiR

class DiaryActions(
    val choose: (Boolean) -> Unit, val open: (Section, LocalDate) -> Unit, val write: (Draft?) -> Unit, val save: () -> Unit, val remove: () -> Unit, val send: () -> Unit,
    /** Shows who got the messages of a batch; null for a teacher, whom the server does not tell. */
    val status: ((batch: String) -> Unit)?, val retry: () -> Unit, val drop: (DiaryChange) -> Unit = {}, val insist: (DiaryChange) -> Unit = {},
)

private val Section.label get() = sectionLabel(className, name)

/** Homework may be in Urdu while the app is in English, or the other way round: each text runs in its own direction. */
private fun TextStyle.ownDirection() = copy(textDirection = TextDirection.Content)

/** Text to read: in the direction of its own language, but on the side where its subject stands. */
@Composable
private fun TextStyle.underSubject() = ownDirection().copy(textAlign = if (LocalLayoutDirection.current == LayoutDirection.Rtl) TextAlign.Right else TextAlign.Left)

@Composable
fun DiaryScreen(state: DiaryState, act: DiaryActions, onBack: () -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    // With little height, the days and the send button scroll with the homework instead of taking its room.
    val low = LocalConfiguration.current.run { screenWidthDp > screenHeightDp || screenHeightDp / fontScale < 600 }
    /** What the person wanted to do when asked about the homework that is not saved. */
    var leaving by remember { mutableStateOf<(() -> Unit)?>(null) }
    fun leave(next: () -> Unit) { if (state.busy) return else if (state.draft?.changed == true) leaving = next else next() }
    // While something is saved or sent the screen stays, so that its answer is seen.
    BackHandler(state.draft != null || state.busy) { leave { act.write(null) } }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding()) {
        SchoolTopAppBar(
            stringResource(R.string.diary_title), onNavigateBack = { leave(onBack) },
            subtitle = state.section?.let { SchoolTime.shortDate(state.date, locale) } ?: " ",
            actions = {
                if (state.sections.isNotEmpty()) HeaderChoice(state.section?.label ?: stringResource(R.string.diary_choose), stringResource(R.string.diary_choose), Modifier.padding(end = 12.dp)) { leave { act.choose(true) } }
            },
        )
        val days: @Composable () -> Unit = { state.section?.let { s -> Days(state) { d -> leave { act.open(s, d) } } } }
        if (!low) days()
        PageBody {
            when {
                state.section != null && state.ready -> {
                    val foot: @Composable () -> Unit = { if (state.draft == null && state.entry != null) Send(state, act) }
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                        if (low) days()
                        state.notRunning?.let { Note(notRunningText(it, state.today), RegisterColors.Amber) }
                        state.problems.forEach { HomeworkProblem(it.subject, it.mine?.homework, it.theirHomework?.homework, it.problem, { act.drop(it) }, { act.insist(it) }) }
                        Lines(state, act, ::leave)
                        if (low) foot()
                    }
                    if (!low) foot()
                }
                state.failure != null -> ErrorState(messageText(state.failure), Modifier.weight(1f), onRetry = act.retry)
                state.loading -> LoadingState(Modifier.weight(1f))
                state.sections.isEmpty() -> Hint(stringResource(R.string.diary_no_class), Modifier.padding(16.dp))
            }
        }
    }
    if (state.choosing) ChoosePanel(state, act.open) { if (state.section == null) onBack() else act.choose(false) }
    leaving?.let { next ->
        ConfirmPanel(stringResource(UiR.string.ui_unsaved_title), stringResource(R.string.diary_unsaved_text, state.draft?.subject.orEmpty()), stringResource(UiR.string.ui_unsaved_leave), false, null, { leaving = null; act.write(null); next() }) { leaving = null }
    }
}

/** A small phone or large letters: fewer things fit side by side. */
@Composable
private fun narrow() = LocalConfiguration.current.run { screenWidthDp / fontScale < 320 }

/** The school days around today; the chosen one is white. */
@Composable
private fun Days(state: DiaryState, onChoose: (LocalDate) -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    Row(Modifier.fillMaxWidth().background(RegisterColors.Blue).besideCutout().padding(start = 12.dp, end = 12.dp, bottom = 12.dp), Arrangement.spacedBy(4.dp)) {
        strip(state.date, state.today, state.off, state.session, if (narrow()) 5 else 6).forEach { d ->
            val on = d == state.date
            Surface(
                { onChoose(d) }, Modifier.weight(1f).heightIn(min = 56.dp).semantics { selected = on }, shape = MaterialTheme.shapes.small,
                color = if (on) Color.White else Color.Transparent, contentColor = if (on) RegisterColors.Blue else Color.White,
            ) {
                Column(Modifier.padding(vertical = 4.dp), Arrangement.Center, Alignment.CenterHorizontally) {
                    Text(d.format(DateTimeFormatter.ofPattern("EEE", locale)), maxLines = 1, softWrap = false, overflow = TextOverflow.Visible, style = MaterialTheme.typography.bodySmall)
                    Text("${d.dayOfMonth}", style = MaterialTheme.typography.titleLarge)
                }
            }
        }
    }
}

@Composable
private fun Lines(state: DiaryState, act: DiaryActions, leave: (() -> Unit) -> Unit) {
    val lines = state.entry?.lines.orEmpty()
    lines.forEach { line ->
        if (line.subjectId == state.draft?.subjectId) Editor(state, state.draft, act, leave)
        else Homework(line, if (state.mayWrite(line.subjectId)) ({ leave { act.write(line.draft()) } }) else null)
    }
    state.draft?.takeIf { d -> lines.none { it.subjectId == d.subjectId } }?.let { Editor(state, it, act, leave) }
    val unwritten = state.unwritten
    Column(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(10.dp)) {
        if (state.subjects.isEmpty() && lines.isEmpty()) Hint(stringResource(R.string.diary_no_subjects))
        else if (lines.isEmpty() && unwritten.isEmpty() && state.draft == null) Hint(stringResource(R.string.diary_none))
        if (unwritten.isNotEmpty()) {
            Text(stringResource(R.string.diary_unwritten), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
            ChoiceGrid(unwritten, { false }, { "+ ${it.subjectName}" }, if (narrow()) 2 else 3, !state.busy) { s -> leave { act.write(Draft(s.subjectId, s.subjectName)) } }
        }
        // While something is being written, its own box says what went wrong.
        if (state.draft == null && state.entry == null) Problem(state.message)
    }
}

@Composable
private fun Homework(line: DiaryLine, onEdit: (() -> Unit)?) {
    val locale = LocalConfiguration.current.locales[0]
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, top = 12.dp, end = if (onEdit == null) 16.dp else 6.dp, bottom = 12.dp), Arrangement.spacedBy(8.dp)) {
        Column(Modifier.weight(1f)) {
            Text(line.subjectName.orEmpty(), style = MaterialTheme.typography.titleMedium)
            Text(line.homework, Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyLarge.underSubject())
            line.notes?.let { Text(it, Modifier.fillMaxWidth(), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium.underSubject()) }
            line.deadline?.let { Text(stringResource(R.string.diary_hand_in, SchoolTime.shortDate(LocalDate.parse(it), locale)), color = RegisterColors.Blue, style = MaterialTheme.typography.titleSmall) }
        }
        if (onEdit != null) IconButton(onEdit) { Icon(Icons.Default.Edit, stringResource(R.string.diary_edit, line.subjectName.orEmpty()), Modifier.size(22.dp), tint = RegisterColors.Blue) }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
private fun Editor(state: DiaryState, d: Draft, act: DiaryActions, leave: (() -> Unit) -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    var picking by remember(d.subjectId) { mutableStateOf(false) }
    var removing by remember(d.subjectId) { mutableStateOf(false) }
    var checked by remember(d.subjectId) { mutableStateOf(false) }
    val focus = remember(d.subjectId) { FocusRequester() }
    // Homework that exists already is tapped where it needs a change.
    LaunchedEffect(d.subjectId) { if (d.from == null) focus.requestFocus() }
    Column(Modifier.fillMaxWidth().background(RegisterColors.LightBlue).padding(16.dp), Arrangement.spacedBy(10.dp)) {
        Text(d.subject, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        state.theirs?.let { theirs ->
            Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.small, color = RegisterColors.LightAmber, contentColor = RegisterColors.Amber) {
                Column(Modifier.padding(12.dp)) {
                    Text(stringResource(R.string.diary_theirs), style = MaterialTheme.typography.titleSmall)
                    Text(theirs.homework, Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyMedium.underSubject())
                    theirs.notes?.let { Text(it, Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyMedium.underSubject()) }
                }
            }
        }
        if (state.gone) Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.small, color = RegisterColors.LightAmber, contentColor = RegisterColors.Amber) {
            Text(stringResource(R.string.diary_gone), Modifier.padding(12.dp), style = MaterialTheme.typography.titleSmall)
        }
        ProvideTextStyle(LocalTextStyle.current.ownDirection()) {
            val words = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
            SchoolTextField(d.homework, { act.write(d.copy(homework = it.take(HOMEWORK))) }, stringResource(R.string.diary_homework), Modifier.focusRequester(focus), error = if (checked && d.homework.isBlank()) stringResource(R.string.diary_homework_needed) else null, enabled = !state.busy, singleLine = false, keyboardOptions = words)
            SchoolTextField(d.note, { act.write(d.copy(note = it.take(NOTE))) }, stringResource(R.string.diary_note), enabled = !state.busy, singleLine = false, keyboardOptions = words)
        }
        SecondaryButton(d.deadline?.let { stringResource(R.string.diary_hand_in, SchoolTime.shortDate(it, locale)) } ?: stringResource(R.string.diary_hand_in_none), { picking = true }, Modifier.fillMaxWidth(), !state.busy)
        Problem(state.message)
        PrimaryButton(stringResource(R.string.diary_save, d.subject), { checked = true; if (d.homework.isBlank()) focus.requestFocus() else act.save() }, Modifier.fillMaxWidth(), enabled = d.homework.isBlank() || d.changed, loading = state.busy)
        if (d.from != null && !state.gone) DangerButton(stringResource(R.string.diary_remove), { removing = true }, Modifier.fillMaxWidth(), !state.busy)
        CancelButton { leave { act.write(null) } }
    }
    HorizontalDivider(color = RegisterColors.Rule)
    if (picking) DeadlinePanel(state, d.deadline, { act.write(d.copy(deadline = it)); picking = false }) { picking = false }
    if (removing) ConfirmPanel(stringResource(R.string.diary_remove_title, d.subject), stringResource(if (state.entry?.lastSentVersion == null) R.string.diary_remove_text else R.string.diary_remove_text_sent), stringResource(R.string.diary_remove), state.busy, null, { removing = false; act.remove() }) { removing = false }
}

private const val HOMEWORK = 2000
private const val NOTE = 1000

@Composable
private fun DeadlinePanel(state: DiaryState, chosen: LocalDate?, onChoose: (LocalDate?) -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    val locale = LocalConfiguration.current.locales[0]
    var other by remember { mutableStateOf(false) }
    val next = nextSchoolDays(state.date, state.off, 3)
    PanelTitle(stringResource(R.string.diary_hand_in_title))
    ChoiceGrid(next, { it == chosen }, { SchoolTime.shortDate(it, locale) }) { onChoose(it) }
    ChoiceButton(if (chosen == null || chosen in next) stringResource(R.string.diary_other_date) else SchoolTime.shortDate(chosen, locale), chosen != null && chosen !in next, Modifier.fillMaxWidth()) { other = true }
    ChoiceButton(stringResource(R.string.diary_hand_in_no_date), chosen == null, Modifier.fillMaxWidth()) { onChoose(null) }
    CancelButton(onClose)
    if (other) PickDate(chosen ?: next.first(), state.date.year..state.date.year + 1, { it >= state.date }, { onChoose(it) }) { other = false }
}

/** The end of the page: who has the diary, and for those who may, the button that sends it. The first tap only asks. */
@Composable
private fun Send(state: DiaryState, act: DiaryActions) {
    val entry = state.entry ?: return
    val current = entry.lastSentVersion == entry.version
    var asked by remember(state.section?.id, state.date, entry.id, entry.version, entry.lastSentVersion, state.parents) { mutableStateOf<Long?>(null) }
    HorizontalDivider(color = RegisterColors.Rule)
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp), Arrangement.spacedBy(8.dp)) {
        Problem(state.message)
        if (state.waiting > 0) Note(stringResource(R.string.diary_waiting), RegisterColors.Amber)
        state.sent?.let { Result(it) }
        if (state.queued) return@Column Note(stringResource(R.string.diary_send_queued), RegisterColors.Amber)
        val batch = state.sent?.takeIf { it.queued + it.skipped > 0 }?.batchId
        if (batch != null && act.status != null) SecondaryButton(stringResource(R.string.diary_who_got_it), { act.status.invoke(batch) }, Modifier.fillMaxWidth())
        when {
            entry.lastSentVersion == null -> if (!state.maySend) Note(stringResource(R.string.diary_saved_not_yours_to_send))
            !current -> Note(stringResource(if (state.maySend) R.string.diary_changed_since_sent else R.string.diary_changed_since_sent_not_yours), RegisterColors.Amber)
            state.sent == null -> Note(stringResource(R.string.diary_was_sent), RegisterColors.Green)
        }
        if (!state.maySend || current && state.sent != null) return@Column
        val count = pluralStringResource(R.plurals.diary_parents, state.parents, state.parents)
        if (!state.sendingOn) {
            PrimaryButton(stringResource(UiR.string.ui_soon_button, stringResource(R.string.diary_send, count)), {}, Modifier.fillMaxWidth(), enabled = false)
            return@Column Note(stringResource(UiR.string.ui_soon_why))
        }
        val yes = asked != null
        val text = when {
            current -> stringResource(if (yes) R.string.diary_send_missed_yes else R.string.diary_send_missed)
            yes -> stringResource(R.string.diary_send_yes, count)
            else -> stringResource(if (entry.lastSentVersion == null) R.string.diary_send else R.string.diary_send_change, count)
        }
        val tap = {
            val at = asked
            // Two quick taps are one: the second would send without anybody having read the question.
            if (at == null) asked = SystemClock.uptimeMillis() else if (SystemClock.uptimeMillis() - at > TOO_QUICK) { asked = null; act.send() }
        }
        if (current && !yes) SecondaryButton(text, tap, Modifier.fillMaxWidth(), !state.busy)
        else PrimaryButton(text, tap, Modifier.fillMaxWidth(), enabled = state.parents > 0, loading = state.busy)
        Note(
            stringResource(
                when {
                    state.parents == 0 -> R.string.diary_no_parents
                    yes -> R.string.diary_send_ask
                    current -> R.string.diary_send_missed_hint
                    else -> R.string.diary_saved
                },
            ),
        )
    }
}

private const val TOO_QUICK = 600L

@Composable
private fun Result(sent: SendAccepted) {
    val parts = listOfNotNull(
        if (sent.queued > 0) pluralStringResource(R.plurals.diary_queued, sent.queued, sent.queued) else null,
        if (sent.duplicates > 0) pluralStringResource(R.plurals.diary_duplicates, sent.duplicates, sent.duplicates) else null,
        if (sent.skipped > 0) pluralStringResource(R.plurals.diary_skipped, sent.skipped, sent.skipped) else null,
    )
    Note(parts.joinToString(" "), if (sent.queued + sent.duplicates > 0) RegisterColors.Green else RegisterColors.Amber)
}

@Composable
private fun Note(text: String, color: Color = RegisterColors.Quiet) = Text(text, Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }, color = color, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodySmall)

@Composable
private fun ChoosePanel(state: DiaryState, onOpen: (Section, LocalDate) -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    val locale = LocalConfiguration.current.locales[0]
    var section by remember { mutableStateOf(state.section) }
    var date by remember { mutableStateOf(state.date) }
    var picking by remember { mutableStateOf(false) }
    PanelTitle(stringResource(R.string.diary_choose))
    ChoiceGrid(state.sections, { it.id == section?.id }, { it.label }) { section = it }
    Text(stringResource(R.string.diary_date), style = MaterialTheme.typography.titleSmall)
    ChoiceButton(SchoolTime.shortDate(date, locale), false, Modifier.fillMaxWidth()) { picking = true }
    PrimaryButton(section?.let { stringResource(R.string.diary_open, it.label) } ?: stringResource(R.string.diary_choose), { section?.let { onOpen(it, date) } }, Modifier.fillMaxWidth(), enabled = section != null)
    CancelButton(onClose)
    if (picking) PickDate(date, state.session.start.year..state.session.endInclusive.year, { it in state.session }, { date = it; picking = false }) { picking = false }
}
