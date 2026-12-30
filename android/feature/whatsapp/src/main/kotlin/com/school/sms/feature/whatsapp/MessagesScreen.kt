package com.school.sms.feature.whatsapp

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.MessageBatchSummary
import com.school.sms.core.network.api.MessageKind
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.WorkRow
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.theme.RegisterColors
import com.school.sms.core.ui.R as UiR

/** Everything that goes to parents, for an admin: what can be sent, what waits for them, and what was sent. [sendingOn]: false until WhatsApp is connected; then only what was sent can be opened. */
@Composable
fun MessagesScreen(state: PageState<NoticeList>, act: NoticesActions, onOpen: (Route) -> Unit, sendingOn: Boolean = true, onBack: () -> Unit) {
    val soon = !sendingOn
    val data = state.data
    SendPage(stringResource(R.string.wa_messages), stringResource(R.string.wa_on_whatsapp), onBack, data != null, state.failure, act.refresh) {
        if (data == null) return@SendPage
        item {
            PartTitle(stringResource(R.string.wa_new))
            if (soon) Hint(stringResource(UiR.string.ui_soon_why), Modifier.padding(16.dp))
            WorkRow(painterResource(UiR.drawable.ic_report), stringResource(R.string.wa_new_results), stringResource(R.string.wa_new_results_detail), soon = soon) { onOpen(Route.SendReportsWizard) }
            WorkRow(painterResource(UiR.drawable.ic_notice), stringResource(R.string.wa_new_notice), stringResource(R.string.wa_new_notice_detail), soon = soon) { act.write(null) }
            WorkRow(painterResource(UiR.drawable.ic_diary), stringResource(R.string.wa_new_diary), stringResource(R.string.wa_new_diary_detail), soon = soon) { onOpen(Route.DiaryPicker) }
        }
        if (data.fromOthers.isNotEmpty() || data.drafts.isNotEmpty()) {
            item { PartTitle(stringResource(R.string.wa_waiting)) }
            items(data.fromOthers, key = { it.id }) { n ->
                WorkRow(painterResource(UiR.drawable.ic_notice), n.title, stringResource(R.string.wa_written_by, n.createdByName ?: "–", day(n.createdAt)), RegisterColors.Amber, stringResource(R.string.wa_check_it), soon) { act.send(n.id) }
            }
            items(data.drafts, key = { it.id }) { n ->
                WorkRow(painterResource(UiR.drawable.ic_notice), n.title, stringResource(R.string.wa_yours, day(n.createdAt)), RegisterColors.Amber, stringResource(R.string.wa_send), soon) { act.send(n.id) }
            }
        }
        item { PartTitle(stringResource(R.string.wa_already_sent)) }
        if (data.batches.isEmpty()) item { Hint(stringResource(R.string.wa_nothing_sent), Modifier.padding(16.dp)) }
        items(data.batches, key = { it.id }) { SentLine(it) { act.status(it.id) } }
        if (data.more) item { SecondaryButton(stringResource(R.string.wa_more), act.more, Modifier.fillMaxWidth().padding(16.dp), enabled = !state.loading) }
    }
}

@Composable
private fun SentLine(b: MessageBatchSummary, onClick: () -> Unit) {
    val (first, second) = batchTitle(b.label.orEmpty(), b.ref)
    val (icon, title) = when (b.kind) {
        MessageKind.RESULT -> UiR.drawable.ic_report to stringResource(R.string.wa_result_of, second, "\u2066$first\u2069")
        MessageKind.DIARY -> UiR.drawable.ic_diary to stringResource(R.string.wa_diary_of, "\u2066$first\u2069")
        MessageKind.NOTICE -> UiR.drawable.ic_notice to first
    }
    val c = b.counts
    val sent = c.sent + c.delivered + c.read
    val detail = when {
        c.pending > 0 -> stringResource(R.string.wa_on_way, sent, sent + c.pending + c.failed)
        c.failed > 0 -> stringResource(R.string.wa_not_arrived, sent, c.failed)
        else -> pluralStringResource(R.plurals.wa_sent_to, sent, sent, day(b.createdAt))
    }
    WorkRow(painterResource(icon), title, detail, if (c.failed > 0) RegisterColors.Red else if (c.pending > 0) RegisterColors.Blue else RegisterColors.Green, if (c.failed > 0) stringResource(R.string.wa_fix_now) else null, onClick = onClick)
}
