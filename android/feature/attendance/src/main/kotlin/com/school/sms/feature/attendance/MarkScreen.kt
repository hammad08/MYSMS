package com.school.sms.feature.attendance

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.school.sms.core.database.SectionRow
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.EmptyState
import com.school.sms.core.ui.components.HeaderButton
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.marginLine
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.theme.RegisterColors
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

internal class StatusLook(val label: Int, val color: Color, val ground: Color)

internal fun look(status: AttendanceStatus) = when (status) {
    AttendanceStatus.PRESENT -> StatusLook(R.string.att_present, RegisterColors.Ink, Color.White)
    AttendanceStatus.ABSENT -> StatusLook(R.string.att_absent, RegisterColors.Red, RegisterColors.LightRed)
    AttendanceStatus.LATE -> StatusLook(R.string.att_late, RegisterColors.Amber, RegisterColors.LightAmber)
    AttendanceStatus.LEAVE -> StatusLook(R.string.att_leave, RegisterColors.Blue, RegisterColors.LightBlue)
}

private val SectionRow.label get() = sectionLabel(className, sectionName)

@Composable
fun MarkScreen(
    state: MarkUiState,
    onMark: (String, AttendanceStatus) -> Unit,
    onSave: (reason: String?, then: () -> Unit) -> Unit,
    onCancelReason: () -> Unit,
    onChoose: (Boolean) -> Unit,
    onOpen: (SectionRow, LocalDate) -> Unit,
    onBack: () -> Unit,
    camera: CardCamera,
    onScan: (Boolean) -> Unit,
    onCard: (String) -> Unit,
    onPresent: (String) -> Unit,
) {
    if (state.scanning && state.section != null) {
        BackHandler { onScan(false) }
        ScanScreen(state, camera, onCard, onPresent) { onScan(false) }
        return
    }
    val locale = LocalConfiguration.current.locales[0]
    /** What the person wanted to do when asked to save first. */
    var leaving by remember { mutableStateOf<(() -> Unit)?>(null) }
    /** The same, while a reason is asked for in between. */
    var afterReason by remember { mutableStateOf({}) }
    fun leave(next: () -> Unit) { if (state.touched) leaving = next else next() }
    BackHandler(enabled = state.touched) { leave(onBack) }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        SchoolTopAppBar(
            title = stringResource(R.string.att_title),
            onNavigateBack = { leave(onBack) },
            subtitle = state.section?.let { "${it.label}, ${SchoolTime.shortDate(state.date, locale)}" },
            actions = {
                if (state.sections.isNotEmpty()) HeaderButton({ leave { onChoose(true) } }, Modifier.padding(end = 12.dp)) { Text(stringResource(R.string.att_change), style = MaterialTheme.typography.titleSmall) }
            },
        )
        when {
            state.rows.isNotEmpty() -> {
                Row(
                    Modifier.fillMaxWidth().background(RegisterColors.Ground).padding(horizontal = 16.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
                ) {
                    val scanned = state.rows.any { it.child.known?.status == AttendanceStatus.PRESENT || it.child.waiting?.token != null } && state.rows.any { it.open }
                    Text(
                        if (state.dayPassed) stringResource(R.string.att_day_passed, SchoolTime.shortDate(state.date, locale))
                        else stringResource(if (state.dayOff) R.string.att_day_off else if (scanned) R.string.att_hint_scanned else R.string.att_hint),
                        Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium,
                    )
                    if (state.canScan && !state.dayOff) SecondaryButton(stringResource(R.string.att_scan), { onScan(true) }, enabled = !state.busy)
                }
                HorizontalDivider(color = RegisterColors.Rule)
                LazyColumn(Modifier.weight(1f).marginLine(47.dp)) {
                    items(state.rows, key = { it.child.studentId }) { ChildRow(it, !state.dayOff, onMark) }
                }
                Footer(state) { afterReason = {}; onSave(null) {} }
            }
            state.loading -> LoadingState(Modifier.weight(1f))
            state.empty != null -> EmptyState(stringResource(R.string.att_title), messageText(state.empty), Modifier.weight(1f))
            else -> Spacer(Modifier.weight(1f))
        }
    }

    if (state.choosing) ChoosePanel(state, onOpen) { if (state.section == null) onBack() else onChoose(false) }
    leaving?.let { next ->
        AskPanel(
            state.section?.label.orEmpty(),
            onSave = { leaving = null; afterReason = next; onSave(null, next) },
            onLeave = { leaving = null; next() },
            onStay = { leaving = null },
        )
    }
    if (state.askReasonFor > 0) ReasonPanel(state.askReasonFor, { onSave(it, afterReason) }, onCancelReason)
}

@Composable
private fun ChildRow(row: MarkRow, enabled: Boolean, onMark: (String, AttendanceStatus) -> Unit) {
    Column {
        Row(Modifier.heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(row.child.rollNo?.toString().orEmpty(), Modifier.width(47.dp), color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
            Column(Modifier.weight(1f).padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp)) {
                Text(row.child.name, style = MaterialTheme.typography.titleMedium)
                if (row.joinedLater) Text(stringResource(R.string.att_joined_later), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodySmall)
            }
            Row(Modifier.padding(end = 10.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                listOf(AttendanceStatus.ABSENT, AttendanceStatus.LATE, AttendanceStatus.LEAVE).forEach { status ->
                    val on = row.choice == status
                    val look = look(status)
                    Surface(
                        onClick = { onMark(row.child.studentId, status) },
                        modifier = Modifier.heightIn(min = 44.dp).semantics { selected = on },
                        enabled = enabled,
                        shape = MaterialTheme.shapes.small,
                        color = if (on) look.ground else Color.White,
                        contentColor = if (on) look.color else RegisterColors.Quiet,
                        border = BorderStroke(1.5.dp, if (on) look.color else Color(0xFFC3CCDF)),
                    ) {
                        Row(Modifier.padding(horizontal = 9.dp), verticalAlignment = Alignment.CenterVertically) { Text(stringResource(look.label), style = MaterialTheme.typography.labelMedium, maxLines = 1) }
                    }
                }
            }
        }
        HorizontalDivider(color = RegisterColors.Rule)
    }
}

@Composable
private fun Footer(state: MarkUiState, onSave: () -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    HorizontalDivider(color = RegisterColors.Rule)
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            AttendanceStatus.entries.forEach { status ->
                val look = look(status)
                Row(Modifier.semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(state.rows.count { it.choice == status && !it.joinedLater }.toString(), Modifier.alignByBaseline(), color = look.color, style = MaterialTheme.typography.headlineMedium)
                    Text(stringResource(look.label), Modifier.alignByBaseline(), color = look.color, style = MaterialTheme.typography.labelMedium)
                }
            }
        }
        val saved = state.save !is SaveState.NotSaved
        val text = when (val s = state.save) {
            SaveState.NotSaved -> stringResource(state.message ?: R.string.att_not_saved)
            is SaveState.OnPhone -> stringResource(R.string.att_saved_on_phone, SchoolTime.clock(s.at, locale))
            is SaveState.OnServer -> stringResource(R.string.att_saved_at, SchoolTime.clock(s.at, locale))
        }
        Text(
            text,
            Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
            color = if (saved) RegisterColors.Green else if (state.message != null) RegisterColors.Red else RegisterColors.Amber,
            textAlign = TextAlign.Center,
            style = MaterialTheme.typography.labelMedium,
        )
        PrimaryButton(stringResource(if (saved) R.string.att_saved else R.string.att_save), onSave, Modifier.fillMaxWidth(), enabled = !saved && !state.dayOff, loading = state.busy)
    }
}

@Composable
private fun PanelTitle(text: String, modifier: Modifier = Modifier) = Text(text, modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)

@Composable
private fun AskPanel(section: String, onSave: () -> Unit, onLeave: () -> Unit, onStay: () -> Unit) = BottomPanel(onStay) {
    PanelTitle(stringResource(R.string.att_ask_title))
    Text(stringResource(R.string.att_ask_text, section), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyLarge)
    PrimaryButton(stringResource(R.string.att_save_and_leave), onSave, Modifier.fillMaxWidth())
    OutlinedButton(onLeave, Modifier.fillMaxWidth().heightIn(min = 50.dp), shape = MaterialTheme.shapes.small, border = BorderStroke(1.5.dp, RegisterColors.Red)) {
        Text(stringResource(R.string.att_leave_without), color = RegisterColors.Red)
    }
    TextButton(onStay, Modifier.fillMaxWidth().heightIn(min = 46.dp)) { Text(stringResource(R.string.att_keep)) }
}

@Composable
private fun ReasonPanel(count: Int, onSave: (String) -> Unit, onCancel: () -> Unit) = BottomPanel(onCancel) {
    var reason by rememberSaveable { mutableStateOf("") }
    var short by remember { mutableStateOf(false) }
    PanelTitle(pluralStringResource(R.plurals.att_reason_title, count, count))
    Text(stringResource(R.string.att_reason_text), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyLarge)
    SchoolTextField(
        reason, { reason = it.take(500); short = false }, stringResource(R.string.att_reason),
        error = if (short) stringResource(R.string.att_reason_short) else null, singleLine = false,
    )
    PrimaryButton(stringResource(R.string.att_reason_save), { if (reason.trim().length < 3) short = true else onSave(reason) }, Modifier.fillMaxWidth())
    TextButton(onCancel, Modifier.fillMaxWidth().heightIn(min = 46.dp)) { Text(stringResource(R.string.att_keep)) }
}

@Composable
private fun Choice(text: String, on: Boolean, modifier: Modifier, onClick: () -> Unit) = Surface(
    onClick, modifier.heightIn(min = 52.dp).semantics { selected = on },
    shape = MaterialTheme.shapes.small,
    color = if (on) RegisterColors.Blue else Color.White,
    contentColor = if (on) Color.White else RegisterColors.Ink,
    border = BorderStroke(1.5.dp, if (on) RegisterColors.Blue else RegisterColors.ControlBorder),
) {
    Row(Modifier.padding(horizontal = 6.dp), Arrangement.Center, Alignment.CenterVertically) { Text(text, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleSmall) }
}

@Composable
private fun ChoosePanel(state: MarkUiState, onOpen: (SectionRow, LocalDate) -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    val locale = LocalConfiguration.current.locales[0]
    var section by remember { mutableStateOf(state.section) }
    var date by remember { mutableStateOf(state.date) }
    var picking by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        PanelTitle(stringResource(R.string.att_choose), Modifier.weight(1f))
        SecondaryButton(stringResource(R.string.att_close), onClose)
    }
    state.sections.chunked(3).forEach { line ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            line.forEach { s -> Choice(s.label, s.sectionId == section?.sectionId, Modifier.weight(1f)) { section = s } }
            repeat(3 - line.size) { Spacer(Modifier.weight(1f)) }
        }
    }
    Text(stringResource(R.string.att_date), style = MaterialTheme.typography.titleSmall)
    val recent = listOf(state.today.minusDays(1), state.today)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        recent.forEach { d -> Choice(SchoolTime.shortDate(d, locale), d == date, Modifier.weight(1f)) { date = d } }
        Choice(if (date in recent) stringResource(R.string.att_pick_date) else SchoolTime.shortDate(date, locale), date !in recent, Modifier.weight(1f)) { picking = true }
    }
    PrimaryButton(section?.let { stringResource(R.string.att_open, it.label) } ?: stringResource(R.string.att_choose), { section?.let { onOpen(it, date) } }, Modifier.fillMaxWidth(), enabled = section != null)
    if (picking) PickDate(date, state.today, { date = it; picking = false }) { picking = false }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PickDate(date: LocalDate, today: LocalDate, onPick: (LocalDate) -> Unit, onClose: () -> Unit) {
    fun millis(d: LocalDate) = d.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
    val picker = rememberDatePickerState(
        initialSelectedDateMillis = millis(date),
        yearRange = today.year - 1..today.year,
        selectableDates = object : SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis <= millis(today)
        },
    )
    DatePickerDialog(
        onDismissRequest = onClose,
        confirmButton = {
            TextButton({ picker.selectedDateMillis?.let { onPick(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) } ?: onClose() }) { Text(stringResource(R.string.att_ok)) }
        },
        dismissButton = { TextButton(onClose) { Text(stringResource(R.string.att_close)) } },
    ) { DatePicker(picker) }
}
