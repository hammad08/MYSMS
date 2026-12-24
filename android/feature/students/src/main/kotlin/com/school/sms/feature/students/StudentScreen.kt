package com.school.sms.feature.students

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.Language
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.page.ConfirmPanel
import com.school.sms.core.ui.page.DangerButton
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageRow
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import java.time.Instant
import java.time.LocalDate

@Composable
private fun Fact(label: String, value: String, alert: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, Modifier.width(118.dp), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyLarge)
        Text(value, Modifier.weight(1f), color = if (alert) RegisterColors.Amber else RegisterColors.Ink, style = MaterialTheme.typography.titleSmall)
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** Keeps numbers and codes from left to right inside Urdu text. */
private fun ltr(text: String) = "\u2066$text\u2069"

/** "Rs 3,500", in every language. */
internal fun rupees(amount: Int) = ltr("Rs %,d".format(java.util.Locale.ROOT, amount))

@Composable
fun StudentScreen(state: PageState<StudentPage>, admin: Boolean, onEdit: () -> Unit, onCard: () -> Unit, onSibling: (String) -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    val s = state.data?.student
    val locale = LocalConfiguration.current.locales[0]
    val room = s?.enrollment?.let { e -> sectionLabel(e.className, e.sectionName).let { if (e.rollNo == null) it else stringResource(R.string.student_roll_in, it, e.rollNo!!) } }
    FormPage(s?.name.orEmpty(), state, onBack, onRetry, subtitle = room, footer = if (!admin) null else ({ PrimaryButton(stringResource(R.string.student_edit), onEdit, Modifier.fillMaxWidth()) })) { page ->
        val student = page.student
        page.attendance?.let {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                Text(ltr("$it%"), style = MaterialTheme.typography.headlineMedium)
                Hint(stringResource(R.string.student_attendance))
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
        if (admin) PageRow(stringResource(R.string.card_title), stringResource(R.string.card_detail), onClick = onCard)
        Text(
            stringResource(R.string.student_parent), Modifier.fillMaxWidth().background(RegisterColors.LightGreen).padding(horizontal = 16.dp, vertical = 11.dp).semantics { heading() },
            color = RegisterColors.Green, style = MaterialTheme.typography.titleSmall,
        )
        val number = student.whatsappNumber?.let(::localPhone) ?: student.whatsappNumberMasked
        Fact(stringResource(R.string.student_number), if (number.isBlank()) stringResource(R.string.student_no_number) else ltr(number), number.isBlank())
        Fact(stringResource(R.string.student_language), stringResource(when (student.preferredLanguage) { Language.UR -> R.string.urdu; Language.EN -> R.string.english; null -> R.string.student_language_school }))
        val agreed = when {
            student.optedOutByStop -> stringResource(R.string.student_said_stop)
            !student.whatsappOptIn -> stringResource(R.string.student_agreed_no)
            student.optedInAt == null -> stringResource(R.string.student_agreed_yes)
            else -> stringResource(R.string.student_agreed_on, longDate(SchoolTime.today(Instant.parse(student.optedInAt!!)), locale))
        }
        Fact(stringResource(R.string.student_agreed), agreed, !student.whatsappOptIn)
        Heading(stringResource(R.string.student_details))
        Fact(stringResource(R.string.student_admission), ltr(student.admissionNo))
        Fact(stringResource(R.string.student_father), student.fatherName)
        student.guardianName?.let { Fact(stringResource(R.string.student_guardian), it) }
        student.fatherCnicMasked?.let { Fact(stringResource(R.string.student_cnic), ltr(it)) }
        Fact(stringResource(R.string.student_born), longDate(LocalDate.parse(student.dateOfBirth), locale))
        Fact(stringResource(R.string.student_address), student.address)
        if (admin) {
            Heading(stringResource(R.string.student_fee))
            val fee = student.monthlyFee
            if (fee == null) Fact(stringResource(R.string.student_fee), stringResource(R.string.student_fee_none))
            else {
                val off = student.feeDiscount ?: 0
                Fact(stringResource(R.string.student_fee), rupees(fee))
                Fact(stringResource(R.string.student_discount), rupees(off))
                Fact(stringResource(R.string.student_to_pay), rupees(fee - off))
            }
        }
        if (page.siblings.isNotEmpty()) Heading(stringResource(R.string.student_siblings))
        page.siblings.forEach { PageRow(it.name, sectionLabel(it.className, it.sectionName), onClick = { onSibling(it.id) }) }
    }
}

@Composable
fun CardScreen(state: PageState<CardData>, school: String, onPrint: (everyone: Boolean) -> Unit, onReplace: (() -> Unit) -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    var asking by remember { mutableStateOf(false) }
    val room = state.data?.card?.let { sectionLabel(it.className, it.sectionName) }
    FormPage(stringResource(R.string.card_title), state, onBack, onRetry, subtitle = state.data?.card?.studentName) { d ->
        Column(Modifier.padding(16.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.small, color = Color.White, border = BorderStroke(1.5.dp, RegisterColors.Ink)) {
                Column {
                    Text(school, Modifier.fillMaxWidth().background(RegisterColors.Blue).padding(horizontal = 14.dp, vertical = 8.dp), color = Color.White, style = MaterialTheme.typography.titleSmall)
                    Row(Modifier.padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Code(d.card.pngBase64)
                        Column(Modifier.weight(1f).padding(start = 8.dp)) {
                            Text(d.card.studentName, style = MaterialTheme.typography.titleLarge)
                            Text(room!!, style = MaterialTheme.typography.bodyLarge)
                            Text(ltr(d.card.admissionNo), style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
            }
            if (!asking) Problem(state.message)
            SecondaryButton(stringResource(R.string.card_print), { onPrint(false) }, Modifier.fillMaxWidth(), enabled = !state.busy)
            SecondaryButton(stringResource(R.string.card_print_all, room!!), { onPrint(true) }, Modifier.fillMaxWidth(), enabled = !state.busy)
            HorizontalDivider(color = RegisterColors.Rule)
            Text(stringResource(R.string.card_lost), style = MaterialTheme.typography.bodyLarge)
            DangerButton(stringResource(R.string.card_new), { asking = true }, Modifier.fillMaxWidth(), !state.busy)
        }
    }
    if (asking) ConfirmPanel(stringResource(R.string.card_new_title), stringResource(R.string.card_new_text), stringResource(R.string.card_new), state.busy, state.message, { onReplace { asking = false } }) { asking = false }
}

@Composable
private fun Code(png: String?) {
    val picture = remember(png) {
        png?.let { android.util.Base64.decode(it, android.util.Base64.DEFAULT) }?.let { android.graphics.BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap()
    } ?: return
    Image(picture, stringResource(R.string.card_code), Modifier.size(170.dp), filterQuality = FilterQuality.None)
}
