package com.school.sms.core.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.school.sms.core.ui.R
import com.school.sms.core.ui.theme.RegisterColors
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

@Composable
fun PanelTitle(text: String, modifier: Modifier = Modifier) = Text(text, modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)

/** One of a few choices shown side by side; the chosen one is filled. */
@Composable
fun ChoiceButton(text: String, on: Boolean, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) = Surface(
    onClick, modifier.heightIn(min = 52.dp).semantics { selected = on },
    enabled = enabled,
    shape = MaterialTheme.shapes.small,
    color = if (on) MaterialTheme.colorScheme.primary else Color.White,
    contentColor = if (on) Color.White else RegisterColors.Ink,
    border = BorderStroke(1.5.dp, if (on) MaterialTheme.colorScheme.primary else RegisterColors.ControlBorder),
) {
    Row(Modifier.padding(horizontal = 6.dp), Arrangement.Center, Alignment.CenterVertically) { Text(text, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleSmall) }
}

/** [options] as buttons, [columns] beside each other. */
@Composable
fun <T> ChoiceGrid(options: List<T>, chosen: (T) -> Boolean, label: @Composable (T) -> String, columns: Int = 3, enabled: Boolean = true, onChoose: (T) -> Unit) {
    options.chunked(columns).forEach { line ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            line.forEach { o -> ChoiceButton(label(o), chosen(o), Modifier.weight(1f), enabled) { onChoose(o) } }
            repeat(columns - line.size) { Spacer(Modifier.weight(1f)) }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PickDate(date: LocalDate, years: IntRange, allowed: (LocalDate) -> Boolean, onPick: (LocalDate) -> Unit, onClose: () -> Unit) {
    fun day(millis: Long) = Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()
    val picker = rememberDatePickerState(
        initialSelectedDateMillis = date.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        yearRange = years,
        selectableDates = object : SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long) = allowed(day(utcTimeMillis))
        },
    )
    DatePickerDialog(
        onDismissRequest = onClose,
        confirmButton = { TextButton({ picker.selectedDateMillis?.let { onPick(day(it)) } ?: onClose() }) { Text(stringResource(R.string.ui_ok)) } },
        dismissButton = { TextButton(onClose) { Text(stringResource(R.string.ui_close)) } },
    ) { DatePicker(picker) }
}
