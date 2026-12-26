package com.school.sms.core.ui.components

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.school.sms.core.ui.R
import com.school.sms.core.ui.theme.RegisterColors
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale

/** Something that was entered on this phone and that the school did not take. The person chooses; nothing is thrown away by itself. [loses]: what [onNo] takes away, to be asked first. */
@Composable
fun ProblemCard(title: String, text: String, no: String, onNo: () -> Unit, yes: String?, onYes: () -> Unit, loses: String? = null) {
    var asking by rememberSaveable { mutableStateOf(false) }
    if (asking && loses != null) ConfirmDialog(title, loses, { asking = false; onNo() }, { asking = false }, no, stringResource(R.string.ui_cancel), destructive = true)
    Column(Modifier.fillMaxWidth().background(RegisterColors.LightAmber).padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(10.dp)) {
        Column {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(text, style = MaterialTheme.typography.bodyLarge)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SecondaryButton(no, { if (loses != null) asking = true else onNo() }, Modifier.weight(1f))
            if (yes != null) SecondaryButton(yes, onYes, Modifier.weight(1f))
        }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** A mark as the phone keeps it, in words. Digits run from left to right in Urdu too. */
@Composable
fun markText(text: String) = when (text) {
    "" -> stringResource(R.string.ui_mark_none)
    "a" -> stringResource(R.string.ui_mark_absent)
    else -> "\u2066$text\u2069"
}

/** Marks as the phone keeps them: empty for none, "a" for absent. [theirs] is null when the school only said no, for the reason [problem]. */
@Composable
fun MarkProblem(name: String, mine: String, theirs: String?, by: String?, problem: String?, onDrop: () -> Unit, onInsist: () -> Unit) =
    if (theirs != null) ProblemCard(
        name,
        if (by == null) stringResource(R.string.ui_mark_differs, markText(theirs), markText(mine)) else stringResource(R.string.ui_mark_differs_by, markText(theirs), by, markText(mine)),
        stringResource(R.string.ui_keep, markText(theirs)), onDrop, stringResource(R.string.ui_use, markText(mine)), onInsist,
    ) else ProblemCard("$name: ${markText(mine)}", stringResource(whyNot(problem)), stringResource(R.string.ui_remove), onDrop, stringResource(R.string.ui_try_again).takeIf { mayWork(problem) }, onInsist)

/** [theirs] is null when the school only said no, or, with the reason "stale", when somebody took the homework out. */
@Composable
fun HomeworkProblem(title: String, mine: String?, theirs: String?, problem: String?, onDrop: () -> Unit, onInsist: () -> Unit) {
    val own = mine ?: stringResource(R.string.ui_homework_removed)
    if (problem == "stale") ProblemCard(
        title, stringResource(R.string.ui_homework_differs, theirs ?: stringResource(R.string.ui_homework_removed), own),
        stringResource(R.string.ui_keep_theirs), onDrop, stringResource(R.string.ui_use_mine), onInsist,
    ) else ProblemCard(title, own + "\n" + stringResource(whyNot(problem)), stringResource(R.string.ui_remove), onDrop, stringResource(R.string.ui_try_again).takeIf { mayWork(problem) }, onInsist)
}

/** [differences]: field, what the school has and what was entered here, when somebody else changed the same. [onCorrect] opens the form of a new student. */
@Composable
fun StudentProblem(name: String, problem: String?, differences: List<Triple<String, String?, String?>>, onDrop: () -> Unit, onInsist: () -> Unit, onCorrect: (() -> Unit)? = null) {
    if (problem == "stale") {
        val lines = differences.map { (field, theirs, mine) ->
            val label = stringResource(fieldName(field))
            if (field in SHOWN) stringResource(R.string.ui_student_differs, label, valueText(field, theirs), valueText(field, mine)) else stringResource(R.string.ui_student_differs_field, label)
        }
        ProblemCard(name, lines.joinToString("\n"), stringResource(R.string.ui_keep_theirs), onDrop, stringResource(R.string.ui_use_mine), onInsist)
    } else if (onCorrect != null) ProblemCard(name, stringResource(whyNot(problem)), stringResource(R.string.ui_remove), onDrop, stringResource(R.string.ui_correct), onCorrect, stringResource(R.string.ui_remove_student_asks))
    else ProblemCard(name, stringResource(whyNot(problem)), stringResource(R.string.ui_remove), onDrop, stringResource(R.string.ui_try_again).takeIf { problem == "roll_no_taken" }, onInsist)
}

/** A change in the setup of the school that was not taken. [differences] as for a student. [isNew]: with it goes what was added to it here. */
@Composable
fun SetupProblem(name: String, problem: String?, differences: List<Triple<String, String?, String?>>, onDrop: () -> Unit, onInsist: () -> Unit, isNew: Boolean = false) {
    if (problem == "stale") {
        val lines = differences.map { (field, theirs, mine) ->
            val number = field.removePrefix("max:").takeIf { it != field }
            val label = if (number != null) stringResource(R.string.ui_field_max, number.substringBeforeLast(':'), number.substringAfterLast(':')) else stringResource(setupField(field))
            if (theirs != null && (number != null || field in PLAIN)) stringResource(R.string.ui_student_differs, label, valueText(field, theirs), valueText(field, mine)) else stringResource(R.string.ui_student_differs_field, label)
        }
        ProblemCard(name, lines.joinToString("\n").ifEmpty { stringResource(R.string.ui_why_changed) }, stringResource(R.string.ui_keep_theirs), onDrop, stringResource(R.string.ui_use_mine), onInsist)
    } else ProblemCard(name, stringResource(whyNot(problem)), stringResource(R.string.ui_remove), onDrop, stringResource(R.string.ui_try_again).takeIf { problem == "locked" || problem == "max_below" || problem == "in_use" }, onInsist, if (isNew) stringResource(R.string.ui_remove_new_asks) else null)
}

private val PLAIN = setOf("name", "start_date", "end_date", "late_cutoff", "pass_mark", "prefix", "digits", "weekly_off", "default_language", "is_active", "is_current", "can_send_results", "can_send_diary", "can_send_notices", "include_year")

/** A value of the server in words: days, languages, yes and no. */
@Composable
private fun valueText(field: String, value: String?): String {
    val locale = LocalConfiguration.current.locales[0]
    val text = when {
        value.isNullOrEmpty() || value == "[]" -> "–"
        field == "weekly_off" -> value.trim('[', ']').split(',').mapNotNull { it.trim().toIntOrNull() }.sorted().joinToString(if (locale.language == "ur") "، " else ", ") { DayOfWeek.of(if (it == 0) 7 else it).getDisplayName(TextStyle.FULL, locale) }
        field == "default_language" || field == "preferred_language" -> Locale.forLanguageTag(value).let { it.getDisplayLanguage(it) }
        value == "true" -> stringResource(R.string.ui_yes)
        value == "false" -> stringResource(R.string.ui_no)
        else -> value
    }
    return "\u2068$text\u2069"
}

@StringRes
private fun setupField(field: String): Int = when (field) {
    "name" -> R.string.ui_field_name
    "start_date" -> R.string.ui_field_starts
    "end_date" -> R.string.ui_field_ends
    "default_language" -> R.string.ui_field_language
    "late_cutoff" -> R.string.ui_field_late
    "weekly_off" -> R.string.ui_field_days_off
    "pass_mark" -> R.string.ui_field_pass
    "bands" -> R.string.ui_field_grades
    "prefix", "include_year", "digits" -> R.string.ui_field_numbers
    "is_active" -> R.string.ui_field_sign_in
    "is_current" -> R.string.ui_field_current
    else -> R.string.ui_field_sending
}

/** Those whose value means something to a person as it is. */
private val SHOWN = setOf("name", "father_name", "guardian_name", "address", "admission_no", "roll_no", "whatsapp_number", "monthly_fee", "fee_discount", "date_of_birth", "whatsapp_opt_in", "preferred_language")

@StringRes
private fun fieldName(field: String): Int = when (field) {
    "name" -> R.string.ui_field_name
    "admission_no" -> R.string.ui_field_admission
    "gender" -> R.string.ui_field_gender
    "date_of_birth" -> R.string.ui_field_born
    "section_id" -> R.string.ui_field_class
    "roll_no" -> R.string.ui_field_roll
    "father_name" -> R.string.ui_field_father
    "family_id" -> R.string.ui_field_cnic
    "guardian_name" -> R.string.ui_field_guardian
    "whatsapp_number" -> R.string.ui_field_whatsapp
    "whatsapp_opt_in" -> R.string.ui_field_permission
    "preferred_language" -> R.string.ui_field_language
    "monthly_fee" -> R.string.ui_field_fee
    "fee_discount" -> R.string.ui_field_discount
    else -> R.string.ui_field_address
}

private fun mayWork(problem: String?) = problem == "locked" || problem == "above_max" || problem == "max_not_set" || problem == "not_yours"

/** Why the school did not take it, in words for the person who entered it. */
@StringRes
fun whyNot(problem: String?): Int = when (problem) {
    "locked" -> R.string.ui_why_locked
    "above_max" -> R.string.ui_why_above_max
    "max_not_set" -> R.string.ui_why_max_not_set
    "not_yours", "not_allowed" -> R.string.ui_why_not_yours
    "not_in_section", "gone", "entry_gone", "unknown_subject", "not_in_class" -> R.string.ui_why_gone
    "changed_meanwhile" -> R.string.ui_why_changed
    "only_line_sent" -> R.string.ui_why_only_line_sent
    "number_taken" -> R.string.ui_why_number_taken
    "roll_no_taken" -> R.string.ui_why_roll_taken
    "student_exists" -> R.string.ui_why_student_exists
    "said_stop" -> R.string.ui_why_said_stop
    "card_replaced" -> R.string.ui_why_card_replaced
    "name_taken" -> R.string.ui_why_name_taken
    "email_taken" -> R.string.ui_why_email_taken
    "weak_password" -> R.string.ui_why_weak_password
    "in_use" -> R.string.ui_why_in_use
    "wrong_section_id" -> R.string.ui_why_no_class
    "max_below" -> R.string.ui_why_max_below
    "outside_session" -> R.string.ui_why_outside_session
    else -> R.string.ui_why_other
}
