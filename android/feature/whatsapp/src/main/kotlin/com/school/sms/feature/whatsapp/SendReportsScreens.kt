package com.school.sms.feature.whatsapp

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.MessageStatus
import com.school.sms.core.network.api.ResultRecipient
import com.school.sms.core.network.api.ResultRecipientOutcome
import com.school.sms.core.network.api.ResultRecipientPreviousSend
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.Session
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.theme.RegisterColors
import java.math.BigDecimal
import kotlinx.coroutines.delay
import com.school.sms.core.ui.R as UiR

class SendReportsActions(
    val session: (Session) -> Unit, val section: (Section) -> Unit, val term: (Int) -> Unit, val toggle: (String) -> Unit, val all: (Boolean) -> Unit, val check: (Boolean) -> Unit,
    val send: () -> Unit,
    /** The problem of the student with this id, and the failed message if there is one. */
    val fix: (Fix, String, String?) -> Unit,
    val refresh: () -> Unit,
)

private enum class Pick { SECTION, TERM, SESSION }

internal val Section.label get() = sectionLabel(className, name)

/** "84%", "78.5%": exactly what the server counted, kept left to right. */
internal fun percent(p: String) = "\u2066${BigDecimal(p).stripTrailingZeros().toPlainString()}%\u2069"

@Composable
fun SendReportsScreen(state: SendReportsState, school: String, admin: Boolean, act: SendReportsActions, onBack: () -> Unit) =
    if (state.checking) CheckReports(state, school, act) else ChooseReports(state, admin, act, onBack)

@Composable
private fun ChooseReports(state: SendReportsState, admin: Boolean, act: SendReportsActions, onBack: () -> Unit) {
    var picking by remember { mutableStateOf<Pick?>(null) }
    var risky by remember { mutableStateOf<ResultRecipient?>(null) }
    val chosen = state.chosen.size
    val ready = state.ready
    val troubles = state.troubles
    SendPage(
        stringResource(R.string.wa_reports), stringResource(R.string.wa_step_1), onBack, state.sessions.isNotEmpty() || !state.loading && state.failure == null, state.failure, act.refresh,
        // Said once: in place of the list when there is none, otherwise at the bottom.
        state.message ?: state.failure.takeIf { state.preview != null || state.section == null || state.term == null }, state.busy,
        footer = if (ready.isEmpty()) null else ({
            PrimaryButton(pluralStringResource(R.plurals.wa_next_check, chosen, chosen), { act.check(true) }, Modifier.fillMaxWidth(), enabled = chosen > 0 && !state.busy && state.unsure == null)
        }),
    ) {
        item {
            val section = @Composable { m: Modifier -> PickField(stringResource(R.string.wa_class), state.section?.label, m, !state.busy) { picking = Pick.SECTION } }
            val term = @Composable { m: Modifier -> PickField(stringResource(R.string.wa_term), state.term?.let { stringResource(R.string.wa_term_n, it) }, m, !state.busy) { picking = Pick.TERM } }
            val session = @Composable { m: Modifier -> PickField(stringResource(R.string.wa_session), state.session?.name?.let { "\u2066$it\u2069" }, m, !state.busy) { picking = Pick.SESSION } }
            // Three beside each other would cut large letters off, and the class must be readable.
            val large = LocalDensity.current.fontScale > 1.15f
            Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 14.dp), Arrangement.spacedBy(10.dp)) {
                if (large) section(Modifier)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (!large) section(Modifier.weight(1.1f))
                    term(Modifier.weight(1f))
                    session(Modifier.weight(1.1f))
                }
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
        val preview = state.preview
        if (preview == null) {
            item {
                Hint(
                    when {
                        state.section == null || state.term == null -> stringResource(if (state.sections.isEmpty() && !state.loading) R.string.wa_no_classes else R.string.wa_choose_both)
                        state.loading -> stringResource(R.string.wa_loading)
                        else -> messageText(state.failure ?: UiR.string.ui_unexpected)
                    },
                    Modifier.padding(16.dp),
                )
            }
            return@SendPage
        }
        if (state.onPhone) item { OnPhone() }
        if (preview.recipients.isEmpty()) item { Hint(stringResource(R.string.wa_no_students), Modifier.padding(16.dp)) }
        if (state.classIncomplete) item {
            Text(
                stringResource(if (preview.termNo == 3) R.string.wa_class_incomplete_all else R.string.wa_class_incomplete), Modifier.fillMaxWidth().background(RegisterColors.LightAmber).padding(16.dp),
                color = RegisterColors.Amber, style = MaterialTheme.typography.bodyMedium,
            )
        }
        if (troubles.isNotEmpty()) {
            item { PartTitle(pluralStringResource(R.plurals.wa_cannot_yet, troubles.size, troubles.size), RegisterColors.LightAmber, RegisterColors.Amber) }
            if (troubles.any { it.second.fix?.open(admin) == false }) item { AskAdmin() }
            items(troubles, key = { "t" + it.first.student.id }) { (r, trouble) ->
                ChildRow(r.student.name, r.student.rollNo, true, stringResource(trouble.text), RegisterColors.Amber) {
                    trouble.fix?.takeIf { it.open(admin) }?.let { fix -> FixButton(fix, r.student.name, !state.busy) { if (fix == Fix.RETRY_ANYWAY) risky = r else act.fix(fix, r.student.id, r.lastMessageId) } }
                }
            }
        }
        if (ready.isNotEmpty()) {
            item {
                PartTitle(stringResource(R.string.wa_selected, chosen, ready.size)) {
                    TextButton({ act.all(chosen < ready.size) }, Modifier.heightIn(min = 44.dp), !state.busy) { Text(stringResource(if (chosen < ready.size) R.string.wa_select_all else R.string.wa_clear_all), style = MaterialTheme.typography.titleSmall) }
                }
            }
            items(ready, key = { "r" + it.student.id }) { r ->
                val id = r.student.id
                val on = id !in state.off
                ChildRow(
                    r.student.name, null, true, if (r.previousSend == ResultRecipientPreviousSend.DIFFERENT) stringResource(R.string.wa_changed_since) else null,
                    modifier = Modifier.toggleable(on, !state.busy, Role.Checkbox) { act.toggle(id) }, lead = { Checkbox(on, null) },
                ) { Mark(r) }
            }
        }
        val already = state.alreadySent
        if (already.isNotEmpty()) {
            item { PartTitle(pluralStringResource(R.plurals.wa_already_report, already.size, already.size)) }
            items(already, key = { "a" + it.student.id }) { r -> ChildRow(r.student.name, r.student.rollNo, true) { r.lastStatus?.let { RowWord(stringResource(it.word)) } } }
        }
    }
    when (picking) {
        Pick.SECTION -> PickPanel(stringResource(R.string.wa_choose_class), { picking = null }) { ChoiceGrid(state.sections, { it.id == state.section?.id }, { it.label }) { act.section(it); picking = null } }
        Pick.TERM -> PickPanel(stringResource(R.string.wa_choose_term), { picking = null }) { ChoiceGrid(listOf(1, 2, 3), { it == state.term }, { stringResource(R.string.wa_term_n, it) }) { act.term(it); picking = null } }
        Pick.SESSION -> PickPanel(stringResource(R.string.wa_choose_session), { picking = null }) { ChoiceGrid(state.sessions, { it.id == state.session?.id }, { "\u2066${it.name}\u2069" }, columns = 2) { act.session(it); picking = null } }
        null -> Unit
    }
    risky?.let { r -> AskAgain(r.student.name, { act.fix(Fix.RETRY_ANYWAY, r.student.id, r.lastMessageId); risky = null }) { risky = null } }
}

@Composable
internal fun PickPanel(title: String, onClose: () -> Unit, content: @Composable () -> Unit) = BottomPanel(onClose) {
    PanelTitle(title)
    content()
    CancelButton(onClose)
}

/** The list was worked out on the phone. */
@Composable
internal fun OnPhone() = Text(stringResource(R.string.wa_on_phone), Modifier.fillMaxWidth().background(RegisterColors.LightAmber).padding(16.dp), color = RegisterColors.Amber, style = MaterialTheme.typography.bodyMedium)

/** For a teacher, instead of the buttons that change a student's record. */
@Composable
internal fun AskAdmin() = Hint(stringResource(R.string.wa_ask_admin), Modifier.padding(horizontal = 16.dp, vertical = 12.dp))

/** The answer of WhatsApp was lost, so a second message may be a repeat. */
@Composable
internal fun AskAgain(name: String, onSend: () -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    PanelTitle(stringResource(R.string.wa_again_title, name))
    Text(stringResource(R.string.wa_again_text), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyLarge)
    PrimaryButton(stringResource(R.string.wa_again_yes), onSend, Modifier.fillMaxWidth())
    CancelButton(onClose)
}

@Composable
private fun Mark(r: ResultRecipient) {
    val p = r.percentage?.let(::percent) ?: return
    if (r.outcome == ResultRecipientOutcome.FAIL) RowWord(stringResource(R.string.wa_fail, p), RegisterColors.Red) else RowWord(p, RegisterColors.Ink)
}

internal val MessageStatus.word get() = when (this) {
    MessageStatus.PENDING -> R.string.wa_waiting
    MessageStatus.SENT -> R.string.wa_sent
    MessageStatus.DELIVERED -> R.string.wa_delivered
    MessageStatus.READ -> R.string.wa_read
    MessageStatus.FAILED -> R.string.wa_failed
    MessageStatus.SKIPPED, MessageStatus.CANCELLED -> R.string.wa_not_sent
}

/** A second tap on "Next" lands where "Send" appears. It must not send. */
private const val SETTLE_MS = 700L

@Composable
private fun CheckReports(state: SendReportsState, school: String, act: SendReportsActions) {
    val preview = state.preview ?: return
    val section = state.section ?: return
    val term = stringResource(R.string.wa_term_n, preview.termNo)
    val chosen = state.chosen
    val byLanguage = chosen.groupBy { it.language }
    var language by rememberSaveable { mutableStateOf(chosen.firstOrNull()?.language ?: Language.UR) }
    var settled by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { delay(SETTLE_MS); settled = true }
    BackHandler { act.check(false) }
    SendPage(
        stringResource(R.string.wa_check), stringResource(R.string.wa_step_2, section.label, term), { act.check(false) }, true, null, act.refresh, state.message, state.busy,
        footer = { PrimaryButton(pluralStringResource(R.plurals.wa_send_reports, chosen.size, chosen.size), act.send, Modifier.fillMaxWidth(), enabled = settled && !state.loading, loading = state.busy) },
    ) {
        item {
            val sample = (byLanguage[language] ?: chosen).firstOrNull() ?: return@item
            Column(Modifier.fillMaxWidth().background(RegisterColors.LightBlue).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(stringResource(R.string.wa_parent_gets, sample.student.name), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
                Languages(byLanguage.keys, sample.language) { language = it }
                Bubble(
                    MessageTexts.result(sample.language, school, preview.termNo, sample.student.name, section.className, section.name, sample.outcome == ResultRecipientOutcome.PASS, sample.percentage.orEmpty()),
                    sample.language, if (sample.language == Language.UR) "رزلٹ کارڈ ٹرم ${preview.termNo}.pdf" else "Report card term ${preview.termNo}.pdf",
                )
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
        item {
            Fact(UiR.drawable.ic_students, pluralStringResource(R.plurals.wa_parents_get, chosen.size, chosen.size), inLanguages(byLanguage[Language.UR].orEmpty().size, byLanguage[Language.EN].orEmpty().size) + " " + stringResource(R.string.wa_only_own))
        }
        if (state.onPhone) item { OnPhone() }
        val left = preview.recipients.size - chosen.size
        if (left > 0) item { Fact(UiR.drawable.ic_warning, pluralStringResource(R.plurals.wa_left_out, left, left), leftOut(state)) }
        if (preview.willLockOnSend) item {
            Fact(UiR.drawable.ic_exams, if (preview.termNo == 3) stringResource(R.string.wa_lock_all, section.label) else stringResource(R.string.wa_lock, term, section.label), stringResource(R.string.wa_lock_text))
        }
    }
}

/** "2: marks are missing, 1: parent has not agreed": every reason with its count. */
@Composable
private fun leftOut(state: SendReportsState): String {
    val reasons = state.troubles.groupingBy { it.second }.eachCount().map { (t, n) -> stringResource(R.string.wa_reason_count, n, stringResource(t.text)) }
    val already = state.alreadySent.size
    val off = state.ready.size - state.chosen.size
    return (reasons + listOfNotNull(
        if (already > 0) stringResource(R.string.wa_reason_count, already, stringResource(R.string.wa_reason_already)) else null,
        if (off > 0) stringResource(R.string.wa_reason_count, off, stringResource(R.string.wa_reason_off)) else null,
    )).joinToString("\n")
}

@Composable
internal fun inLanguages(urdu: Int, english: Int) = stringResource(if (english == 0) R.string.wa_all_urdu else if (urdu == 0) R.string.wa_all_english else R.string.wa_in_languages, urdu, english)

/** Both languages as buttons, when both are used. */
@Composable
internal fun Languages(used: Collection<Language>, shown: Language, onChoose: (Language) -> Unit) {
    if (used.size > 1) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ChoiceButton(stringResource(R.string.wa_urdu), shown == Language.UR, Modifier.weight(1f)) { onChoose(Language.UR) }
        ChoiceButton(stringResource(R.string.wa_english), shown == Language.EN, Modifier.weight(1f)) { onChoose(Language.EN) }
    }
}

@Composable
internal fun Fact(icon: Int, title: String, text: String) = Column {
    Row(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(12.dp)) {
        Icon(painterResource(icon), contentDescription = null, Modifier.size(24.dp), tint = RegisterColors.Blue)
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Hint(text)
        }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}
