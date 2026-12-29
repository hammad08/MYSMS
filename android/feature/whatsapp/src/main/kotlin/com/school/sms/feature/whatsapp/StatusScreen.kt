package com.school.sms.feature.whatsapp

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.AudienceType
import com.school.sms.core.network.api.Message
import com.school.sms.core.network.api.MessageKind
import com.school.sms.core.network.api.MessageStatus
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.theme.RegisterColors
import kotlinx.serialization.json.JsonObject

private val WaitingColor = Color(0xFFCDD4EA)

class StatusActions(val fix: (Fix, Message) -> Unit, val retryAll: () -> Unit, val sendToOthers: (String) -> Unit, val home: () -> Unit, val refresh: () -> Unit, /** False until WhatsApp is connected: nothing can be sent again. */ val sendingOn: Boolean = true)

/** The label of a batch is in English; the term and "all parents" are said in the language of the app. */
@Composable
internal fun batchTitle(label: String, ref: JsonObject): Pair<String, String> {
    val last = label.substringAfterLast(", ")
    val first = label.substringBeforeLast(", ")
    val term = ref.number("term_no")
    return first to when {
        term != null -> stringResource(R.string.wa_term_n, term)
        ref.text("audience_type") == AudienceType.ALL.value -> stringResource(R.string.wa_all_parents)
        else -> "\u2066$last\u2069"
    }
}

/** How a send is doing: of results, a notice or the diary. */
@Composable
fun StatusScreen(state: PageState<SendStatus>, admin: Boolean, act: StatusActions, onBack: () -> Unit) {
    val data = state.data
    val batch = data?.batch
    var risky by remember { mutableStateOf<Message?>(null) }
    val title = when (batch?.kind) {
        null -> " "
        MessageKind.RESULT -> stringResource(if (data.sending) R.string.wa_sending_reports else R.string.wa_reports_done)
        MessageKind.NOTICE -> stringResource(if (data.sending) R.string.wa_sending_notice else R.string.wa_notice_done)
        MessageKind.DIARY -> stringResource(if (data.sending) R.string.wa_sending_diary else R.string.wa_diary_done)
    }
    val subtitle = batch?.label?.let { batchTitle(it, batch.ref) }?.let { (a, b) -> stringResource(R.string.wa_pair, if (batch.kind == MessageKind.NOTICE) a else "\u2066$a\u2069", b) }
    SendPage(title, subtitle ?: " ", onBack, data != null, state.failure, act.refresh, state.message, footer = {
        if (data?.sending == true) Text(stringResource(R.string.wa_continues), Modifier.fillMaxWidth(), color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
        batch?.ref?.text("notice_id")?.takeIf { act.sendingOn }?.let { id -> SecondaryButton(stringResource(R.string.wa_send_to_others), { act.sendToOthers(id) }, Modifier.fillMaxWidth()) }
        SecondaryButton(stringResource(R.string.wa_home), act.home, Modifier.fillMaxWidth())
    }) {
        if (data == null) return@SendPage
        val help = data.batch.messages.filter { it.status == MessageStatus.FAILED }
        val left = data.batch.messages.filter { it.status == MessageStatus.SKIPPED || it.status == MessageStatus.CANCELLED }
        val rest = data.batch.messages - help.toSet() - left.toSet()
        val asksAdmin = { m: Message -> data.trouble(m)?.fix?.open(admin) == false }
        item { Summary(data) }
        if (help.isNotEmpty()) {
            item {
                PartTitle(pluralStringResource(R.plurals.wa_need_help, help.size, help.size), RegisterColors.LightRed, RegisterColors.Red) {
                    if (act.sendingOn && help.count { data.trouble(it)?.fix == Fix.RETRY } > 1) TextButton(act.retryAll, Modifier.heightIn(min = 44.dp), !state.busy) { Text(stringResource(R.string.wa_retry_all), color = RegisterColors.Blue, style = MaterialTheme.typography.titleSmall) }
                }
            }
            if (help.any(asksAdmin)) item { AskAdmin() }
            troubled(help, data, RegisterColors.Red, admin, act.sendingOn, !state.busy) { fix, m -> if (fix == Fix.RETRY_ANYWAY) risky = m else act.fix(fix, m) }
        }
        if (left.isNotEmpty()) {
            item { PartTitle(pluralStringResource(R.plurals.wa_not_sent_to, left.size, left.size), RegisterColors.LightAmber, RegisterColors.Amber) }
            if (left.any(asksAdmin) && help.none(asksAdmin)) item { AskAdmin() }
            troubled(left, data, RegisterColors.Amber, admin, act.sendingOn, !state.busy, act.fix)
        }
        if (rest.isNotEmpty()) {
            if (help.isNotEmpty() || left.isNotEmpty()) item { PartTitle(stringResource(R.string.wa_everyone_else)) }
            items(rest, key = { it.id }) { m -> ChildRow(m.studentName.orEmpty(), null, false) { RowWord(stringResource(m.status.word)) } }
        }
    }
    risky?.let { m -> AskAgain(m.studentName.orEmpty(), { act.fix(Fix.RETRY_ANYWAY, m); risky = null }) { risky = null } }
}

private fun LazyListScope.troubled(messages: List<Message>, data: SendStatus, tone: Color, admin: Boolean, sendingOn: Boolean, enabled: Boolean, onFix: (Fix, Message) -> Unit) = items(messages, key = { it.id }) { m ->
    val trouble = data.trouble(m) ?: return@items
    ChildRow(m.studentName.orEmpty(), null, false, stringResource(trouble.text), tone) {
        trouble.fix?.takeIf { it.open(admin) && (sendingOn || it != Fix.RETRY && it != Fix.RETRY_ANYWAY && it != Fix.SEND_ANEW) }?.let { FixButton(it, m.studentName.orEmpty(), enabled) { onFix(it, m) } }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Summary(data: SendStatus) {
    val counts = data.batch.counts
    val parts = listOf(Triple(data.sent, RegisterColors.Green, R.string.wa_count_sent), Triple(counts.failed, RegisterColors.Red, R.string.wa_count_failed), Triple(counts.pending, WaitingColor, R.string.wa_count_waiting))
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.wa_sent_of, data.sent, data.outOf), Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineLarge)
        if (data.outOf > 0) Row(Modifier.fillMaxWidth().height(16.dp).clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            parts.filter { it.first > 0 }.forEach { (n, color, _) -> Box(Modifier.weight(n.toFloat()).height(16.dp).background(color, RoundedCornerShape(2.dp))) }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            parts.filter { it.first > 0 }.forEach { (n, color, text) -> Legend(stringResource(text, n), color) }
            if (data.notSent > 0) Legend(stringResource(R.string.wa_count_not_sent, data.notSent), null)
        }
        if (data.batch.duplicates > 0) Hint(pluralStringResource(R.plurals.wa_had_it, data.batch.duplicates, data.batch.duplicates))
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
private fun Legend(text: String, color: Color?) = Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
    if (color != null) Box(Modifier.size(12.dp).background(color, RoundedCornerShape(2.dp)))
    Text(text, style = MaterialTheme.typography.bodyMedium)
}
