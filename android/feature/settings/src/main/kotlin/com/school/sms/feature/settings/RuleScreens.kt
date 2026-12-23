package com.school.sms.feature.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.AdmissionNumbering
import com.school.sms.core.network.api.AttendanceSettings
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.theme.RegisterColors
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import com.school.sms.core.ui.R as UiR

/** "8:30 am" for the server's "08:30". */
internal fun clock(time: String, locale: Locale): String = "\u2066" + LocalTime.parse(time).format(DateTimeFormatter.ofPattern("h:mm a", locale)).lowercase(locale) + "\u2069"

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AttendanceTimesScreen(state: PageState<AttendanceSettings>, onSave: (String, List<Int>, () -> Unit) -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    var cutoff by remember(state.data) { mutableStateOf(state.data?.lateCutoff ?: "08:30") }
    var off by remember(state.data) { mutableStateOf(state.data?.weeklyOff.orEmpty().toSet()) }
    var picking by remember { mutableStateOf(false) }
    val changed = state.data?.let { it.lateCutoff != cutoff || it.weeklyOff.toSet() != off } == true
    FormPage(stringResource(R.string.times_title), state, onBack, onRetry, unsaved = changed, footer = {
        PrimaryButton(stringResource(UiR.string.ui_save), { onSave(cutoff, off.toList(), onBack) }, Modifier.fillMaxWidth(), enabled = changed, loading = state.busy)
    }) {
        Column(Modifier.fillMaxWidth().background(RegisterColors.LightBlue).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.times_late_after), style = MaterialTheme.typography.bodyLarge)
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Text(clock(cutoff, locale), style = MaterialTheme.typography.displaySmall)
                SecondaryButton(stringResource(R.string.times_change), { picking = true })
            }
            Hint(stringResource(R.string.times_hint))
        }
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.times_holidays), style = MaterialTheme.typography.titleSmall)
            // At least one school day must be left.
            ChoiceGrid((0..6).toList(), { it in off }, { weekday(it, locale) }, columns = 4) { d -> if (d in off) off -= d else if (off.size < 6) off += d }
            Hint(stringResource(R.string.times_holidays_hint))
        }
    }
    if (picking) BottomPanel({ picking = false }) {
        val now = LocalTime.parse(cutoff)
        val picker = rememberTimePickerState(now.hour, now.minute, is24Hour = false)
        PanelTitle(stringResource(R.string.times_late_after))
        TimePicker(picker, Modifier.align(Alignment.CenterHorizontally))
        PrimaryButton(stringResource(com.school.sms.core.ui.R.string.ui_ok), { cutoff = "%02d:%02d".format(Locale.ROOT, picker.hour, picker.minute); picking = false }, Modifier.fillMaxWidth())
        CancelButton { picking = false }
    }
}

@Composable
fun NumberingScreen(state: PageState<Numbering>, onSave: (AdmissionNumbering, () -> Unit) -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    val saved = state.data?.saved
    var prefix by remember(saved) { mutableStateOf(saved?.prefix.orEmpty()) }
    var year by remember(saved) { mutableStateOf(saved?.includeYear ?: true) }
    var digits by remember(saved) { mutableStateOf(saved?.digits ?: 4) }
    val draft = AdmissionNumbering(prefix.ifEmpty { null }, year, digits)
    val changed = saved != null && (draft.prefix.orEmpty() != saved.prefix.orEmpty() || year != saved.includeYear || digits != saved.digits)
    FormPage(stringResource(R.string.numbers_title), state, onBack, onRetry, subtitle = stringResource(R.string.numbers_subtitle), unsaved = changed, footer = {
        PrimaryButton(stringResource(UiR.string.ui_save), { onSave(draft, onBack) }, Modifier.fillMaxWidth(), enabled = changed, loading = state.busy)
    }) { d ->
        d.preview?.let { p ->
            Column(Modifier.fillMaxWidth().background(RegisterColors.LightBlue).padding(horizontal = 16.dp, vertical = 20.dp)) {
                // With or without the year the server counts apart, so then only the look of the number is certain.
                Text(stringResource(if (year == d.saved.includeYear) R.string.numbers_next else R.string.numbers_look), style = MaterialTheme.typography.bodyLarge)
                Text("\u2066${admissionNumber(draft, d.saved, p.next, p.year)}\u2069", style = MaterialTheme.typography.displaySmall)
            }
        }
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SchoolTextField(prefix, { if (PREFIX.matches(it)) prefix = it }, stringResource(R.string.numbers_prefix), helperText = stringResource(R.string.numbers_prefix_hint), leftToRight = true)
            Text(stringResource(R.string.numbers_year), style = MaterialTheme.typography.titleSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ChoiceButton(stringResource(R.string.yes), year, Modifier.weight(1f)) { year = true }
                ChoiceButton(stringResource(R.string.no), !year, Modifier.weight(1f)) { year = false }
            }
            Text(stringResource(R.string.numbers_digits), style = MaterialTheme.typography.titleSmall)
            ChoiceGrid(listOf(3, 4, 5, 6), { it == digits }, { "$it" }, columns = 4) { digits = it }
            Hint(stringResource(R.string.numbers_hint))
        }
    }
}
