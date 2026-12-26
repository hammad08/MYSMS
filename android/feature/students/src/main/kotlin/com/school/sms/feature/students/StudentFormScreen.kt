package com.school.sms.feature.students

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.Gender
import com.school.sms.core.network.api.Language
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.page.ConfirmPanel
import com.school.sms.core.ui.page.DangerButton
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import java.time.LocalDate

private val DATE = Grouped(2, 2, 4, separator = '/')
private val CNIC = Grouped(5, 7, 1, separator = '-')
private val WORDS = KeyboardOptions(capitalization = KeyboardCapitalization.Words)
private val DIGITS = KeyboardOptions(keyboardType = KeyboardType.Number)

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun StudentFormScreen(state: PageState<FormData>, onSave: (StudentForm) -> Unit, onRemove: () -> Unit, onBack: () -> Unit, onRetry: () -> Unit, today: LocalDate = SchoolTime.today(), toParent: Boolean = false) {
    val data = state.data
    val new = data?.student == null
    // Kept while the list of classes is read again; a refused save must not empty the form.
    var form by remember(data != null) { mutableStateOf(data?.start) }
    var checked by remember { mutableStateOf(false) }
    var more by remember(data != null) { mutableStateOf(!new) }
    var choosing by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    var presses by remember { mutableIntStateOf(0) }
    val places = remember { Field.entries.associateWith { BringIntoViewRequester() } }
    val wrong = if (checked) form?.problems(new, today).orEmpty() else emptySet()
    FormPage(
        stringResource(if (new) R.string.student_add else R.string.student_edit), state, onBack, onRetry,
        subtitle = if (new) data?.nextNumber?.let { stringResource(R.string.student_next_number, "\u2066$it\u2069") } else data?.student?.name,
        unsaved = form != data?.start,
        footer = { d ->
            if (wrong.isNotEmpty()) Problem(R.string.student_check)
            PrimaryButton(stringResource(if (new) R.string.student_save else R.string.student_save_changes), {
                checked = true
                presses++
                form?.let { if (it.problems(new, today).isEmpty()) onSave(it) else if (Field.ROLL in it.problems(new, today)) more = true }
            }, Modifier.fillMaxWidth(), enabled = form != d.start, loading = state.busy)
        },
    ) { d ->
        // The first field in red may be out of view.
        LaunchedEffect(presses) { wrong.firstOrNull()?.let { places.getValue(it).bringIntoView() } }
        fun at(field: Field) = Modifier.bringIntoViewRequester(places.getValue(field))
        val f = form ?: return@FormPage
        val sections = d.classes.flatMap { it.second }
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SchoolTextField(f.name, { form = f.copy(name = it.take(120)) }, stringResource(R.string.student_name), at(Field.NAME), error = needed(Field.NAME in wrong), keyboardOptions = WORDS)
            Either(R.string.student_gender, listOf(Gender.F to R.string.student_girl, Gender.M to R.string.student_boy), f.gender) { form = f.copy(gender = it) }
            Missing(Field.GENDER in wrong, at(Field.GENDER))
            SchoolTextField(
                f.born, { form = f.copy(born = digits(it, 8)) }, stringResource(R.string.student_born), at(Field.BORN), helperText = stringResource(R.string.student_born_hint),
                error = if (Field.BORN in wrong) stringResource(R.string.student_born_wrong) else null, keyboardOptions = DIGITS, visualTransformation = DATE, leftToRight = true,
            )
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(stringResource(R.string.students_class), style = MaterialTheme.typography.titleSmall)
                val room = sections.find { it.id == f.sectionId }
                SecondaryButton(room?.let { sectionLabel(it.className, it.name) } ?: stringResource(R.string.students_choose_class), { choosing = true }, Modifier.fillMaxWidth())
                if (sections.isEmpty()) Hint(stringResource(R.string.student_no_classes))
            }
            Missing(Field.SECTION in wrong, at(Field.SECTION))
            SchoolTextField(f.father, { form = f.copy(father = it.take(120)) }, stringResource(R.string.student_father_name), at(Field.FATHER), error = needed(Field.FATHER in wrong), keyboardOptions = WORDS)
            SchoolTextField(
                f.cnic, { form = f.copy(cnic = digits(it, 13)) }, stringResource(R.string.student_cnic), at(Field.CNIC),
                helperText = d.student?.fatherCnicMasked?.let { stringResource(R.string.student_cnic_saved, "\u2066$it\u2069") },
                error = if (Field.CNIC in wrong) stringResource(R.string.student_cnic_wrong) else null, keyboardOptions = DIGITS, visualTransformation = CNIC, leftToRight = true,
            )
            SchoolTextField(f.address, { form = f.copy(address = it.take(500)) }, stringResource(R.string.student_address), at(Field.ADDRESS), error = needed(Field.ADDRESS in wrong), keyboardOptions = WORDS)
            SchoolTextField(f.fee, { form = f.copy(fee = digits(it, 7)) }, stringResource(R.string.student_fee), helperText = stringResource(R.string.student_fee_hint), keyboardOptions = DIGITS, leftToRight = true)
            SchoolTextField(
                f.discount, { form = f.copy(discount = digits(it, 7)) }, stringResource(R.string.student_discount), at(Field.DISCOUNT),
                helperText = f.toPay()?.takeIf { f.discount.isNotEmpty() }?.let { stringResource(R.string.student_to_pay_hint, rupees(it)) } ?: stringResource(R.string.student_discount_hint),
                error = if (Field.DISCOUNT in wrong) stringResource(R.string.student_discount_wrong) else null, keyboardOptions = DIGITS, leftToRight = true,
            )
            if (!more) TextButton({ more = true }) { Text(stringResource(R.string.student_more)) }
            else {
                SchoolTextField(f.admissionNo, { form = f.copy(admissionNo = it.take(50)) }, stringResource(R.string.student_admission), helperText = if (new) stringResource(R.string.student_admission_hint) else null, leftToRight = true)
                SchoolTextField(f.roll, { form = f.copy(roll = digits(it, 4)) }, stringResource(R.string.student_roll), at(Field.ROLL), error = needed(Field.ROLL in wrong), keyboardOptions = DIGITS)
                SchoolTextField(f.guardian, { form = f.copy(guardian = it.take(120)) }, stringResource(R.string.student_guardian_name), keyboardOptions = WORDS)
            }
        }
        Parent(f, d, Field.PHONE in wrong, toParent, at(Field.PHONE)) { form = it }
        if (!new) Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            DangerButton(stringResource(R.string.student_remove), { removing = true }, Modifier.fillMaxWidth(), !state.busy)
            Hint(stringResource(R.string.student_remove_hint))
        }
    }
    if (choosing) SectionPanel(data!!.classes.flatMap { it.second }, form?.sectionId, everything = false, { s -> form = form?.copy(sectionId = s?.id, roll = if (s?.id == form?.sectionId) form!!.roll else ""); choosing = false }) { choosing = false }
    if (removing) ConfirmPanel(stringResource(R.string.student_remove_title, data?.student?.name.orEmpty()), stringResource(R.string.student_remove_text), stringResource(R.string.student_remove), state.busy, state.message, onRemove) { removing = false }
}

private fun digits(text: String, most: Int) = text.filter { it in '0'..'9' }.take(most)

@Composable
private fun needed(missing: Boolean) = if (missing) stringResource(R.string.student_needed) else null

@Composable
private fun Missing(missing: Boolean, modifier: Modifier) = Box(modifier) { if (missing) Problem(R.string.student_needed) }

@Composable
private fun <T> Either(label: Int, options: List<Pair<T, Int>>, chosen: T?, onChoose: (T) -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    Text(stringResource(label), style = MaterialTheme.typography.titleSmall)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { options.forEach { (value, text) -> ChoiceButton(stringResource(text), chosen == value, Modifier.weight(1f)) { onChoose(value) } } }
}

/** Scrolls to this part once, when the page was opened for it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Modifier.showFirst(first: Boolean): Modifier {
    if (!first) return this
    val here = remember { BringIntoViewRequester() }
    var done by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (!done) here.bringIntoView(); done = true }
    return bringIntoViewRequester(here)
}

/** Where messages go, and whether they may. The box is never ticked by the app. */
@Composable
private fun Parent(f: StudentForm, d: FormData, wrong: Boolean, first: Boolean, number: Modifier, onChange: (StudentForm) -> Unit) = Column(
    Modifier.showFirst(first).fillMaxWidth().background(RegisterColors.LightGreen).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp),
) {
    Text(stringResource(R.string.student_parent), Modifier.semantics { heading() }, color = RegisterColors.Green, style = MaterialTheme.typography.titleMedium)
    val same = fullPhone(f.phone) == fullPhone(d.start.phone)
    SchoolTextField(
        f.phone, { onChange(f.withPhone(it.take(20), d.start)) }, stringResource(R.string.student_whatsapp), number,
        error = if (wrong) stringResource(R.string.student_phone_wrong) else null, helperText = stringResource(R.string.student_phone_hint), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), leftToRight = true,
    )
    Either(R.string.student_messages_in, listOf(Language.UR to R.string.urdu, Language.EN to R.string.english), f.language) { onChange(f.copy(language = it)) }
    val stopped = d.student?.optedOutByStop == true && same
    Row(
        Modifier.fillMaxWidth().toggleable(f.agreed, !stopped, Role.Checkbox) { onChange(f.copy(agreed = it)) }.heightIn(min = 48.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(f.agreed, null, enabled = !stopped, colors = CheckboxDefaults.colors(checkedColor = RegisterColors.Green))
        Column {
            Text(stringResource(R.string.student_agrees), style = MaterialTheme.typography.titleSmall)
            if (!same && d.start.agreed && !f.agreed) Text(stringResource(R.string.student_agrees_again), color = RegisterColors.Amber, style = MaterialTheme.typography.titleSmall)
            else Hint(stringResource(if (stopped) R.string.student_stopped else if (f.agreed) R.string.student_agrees_yes else R.string.student_agrees_no))
        }
    }
}
