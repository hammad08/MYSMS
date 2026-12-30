package com.school.sms.feature.whatsapp

import com.school.sms.core.ui.page.Problem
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
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.school.sms.core.network.api.AudienceType
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.MessageBatchSummary
import com.school.sms.core.network.api.Notice
import com.school.sms.core.network.api.NoticePreview
import com.school.sms.core.network.api.NoticePreviewTemplateName
import com.school.sms.core.network.api.NoticeStatus
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageRow
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.theme.HankenGrotesk
import com.school.sms.core.ui.theme.NotoNastaliq
import com.school.sms.core.ui.theme.RegisterColors
import java.time.Instant
import com.school.sms.core.ui.R as UiR

@Composable
internal fun day(at: String) = SchoolTime.shortDate(SchoolTime.today(Instant.parse(at)), LocalConfiguration.current.locales[0])

class NoticesActions(val write: (String?) -> Unit, val send: (String) -> Unit, val status: (String) -> Unit, val more: () -> Unit, val refresh: () -> Unit)

@Composable
fun NoticesScreen(state: PageState<NoticeList>, maySend: Boolean, act: NoticesActions, sendingOn: Boolean = true, onBack: () -> Unit) {
    val data = state.data
    SendPage(stringResource(R.string.wa_notices), stringResource(R.string.wa_notices_detail), onBack, data != null, state.failure, act.refresh, footer = {
        PrimaryButton(stringResource(R.string.wa_write).let { if (sendingOn) it else stringResource(UiR.string.ui_soon_button, it) }, { act.write(null) }, Modifier.fillMaxWidth(), enabled = sendingOn)
    }) {
        if (data == null) return@SendPage
        if (data.fromOthers.isNotEmpty()) {
            item { PartTitle(stringResource(R.string.wa_from_teachers), RegisterColors.LightAmber, RegisterColors.Amber) }
            items(data.fromOthers, key = { it.id }) { n -> PageRow(n.title, stringResource(R.string.wa_pair, n.createdByName ?: "–", day(n.createdAt)), stringResource(R.string.wa_check_it).takeIf { sendingOn }, alert = true, onClick = if (sendingOn) ({ act.send(n.id) }) else null) }
        }
        if (data.drafts.isNotEmpty()) {
            item { PartTitle(stringResource(if (maySend) R.string.wa_ready else R.string.wa_with_admin)) }
            items(data.drafts, key = { it.id }) { n -> PageRow(n.title, day(n.createdAt), stringResource(if (maySend) R.string.wa_send else R.string.wa_edit).takeIf { sendingOn }, onClick = if (sendingOn) ({ if (maySend) act.send(n.id) else act.write(n.id) }) else null) }
        }
        if (data.batches.isNotEmpty()) {
            item { PartTitle(stringResource(R.string.wa_sent)) }
            items(data.batches, key = { it.id }) { SentRow(it) { act.status(it.id) } }
            if (data.more) item { SecondaryButton(stringResource(R.string.wa_more), act.more, Modifier.fillMaxWidth().padding(16.dp), enabled = !state.loading) }
        }
        if (data.sent.isNotEmpty()) {
            item { PartTitle(stringResource(R.string.wa_sent)) }
            items(data.sent, key = { it.id }) { n -> PageRow(n.title, day(n.sentAt ?: n.createdAt), onClick = if (maySend && sendingOn) ({ act.send(n.id) }) else null) }
        }
        if (listOf(data.fromOthers, data.drafts, data.batches, data.sent).all { it.isEmpty() }) item { Hint(stringResource(R.string.wa_no_notices), Modifier.padding(16.dp)) }
    }
}

@Composable
private fun SentRow(b: MessageBatchSummary, onClick: () -> Unit) {
    val (title, audience) = batchTitle(b.label.orEmpty(), b.ref)
    val sent = b.counts.run { sent + delivered + read }
    PageRow(title, stringResource(R.string.wa_pair, audience, day(b.createdAt)), stringResource(R.string.wa_sent_of, sent, sent + b.counts.failed + b.counts.pending), alert = b.counts.failed > 0, onClick = onClick)
}

/** [onNext] is null for a teacher who may not send: an admin finds the saved notice in their own list. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun WriteNoticeScreen(state: PageState<Draft>, onNext: ((NoticeForm) -> Unit)?, onSave: (NoticeForm) -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    val saved = state.data?.notice?.let(::formOf) ?: NoticeForm()
    var title by rememberSaveable { mutableStateOf<String?>(null) }
    var english by rememberSaveable { mutableStateOf<String?>(null) }
    var urdu by rememberSaveable { mutableStateOf<String?>(null) }
    val form = NoticeForm(title ?: saved.title, english ?: saved.english, urdu ?: saved.urdu)
    val sent = state.data?.notice?.status == NoticeStatus.SENT
    var checked by rememberSaveable { mutableStateOf(false) }
    var presses by remember { mutableIntStateOf(0) }
    val top = remember { BringIntoViewRequester() }
    val noTitle = checked && form.title.isBlank()
    val noText = checked && form.english.isBlank() && form.urdu.isBlank()
    // The buttons always work: a tap says in red what is still missing.
    val go = { next: (NoticeForm) -> Unit -> checked = true; presses++; if (form.complete) next(form) }
    FormPage(
        stringResource(R.string.wa_write), state, onBack, onRetry, stringResource(if (onNext != null) R.string.wa_on_whatsapp else R.string.wa_admin_sends), unsaved = form != saved,
        footer = {
            if (sent) Hint(stringResource(R.string.wa_notice_was_sent))
            if (onNext != null) {
                PrimaryButton(stringResource(R.string.wa_next_who), { go(onNext) }, Modifier.fillMaxWidth(), !sent, state.busy)
                SecondaryButton(stringResource(R.string.wa_save_later), { go(onSave) }, Modifier.fillMaxWidth(), !sent && !state.busy)
            } else PrimaryButton(stringResource(R.string.wa_save_admin), { go(onSave) }, Modifier.fillMaxWidth(), !sent, state.busy)
        },
    ) {
        // What is red may be out of view.
        LaunchedEffect(presses) { if (noTitle || noText) top.bringIntoView() }
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            SchoolTextField(form.title, { title = it.take(100) }, stringResource(R.string.wa_title), Modifier.bringIntoViewRequester(top), error = if (noTitle) stringResource(R.string.wa_title_needed) else null, enabled = !sent, keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences))
            if (noText) Problem(R.string.wa_text_needed)
            TextBox(stringResource(R.string.wa_in_english), form.english, Language.EN, !sent, noText) { english = it }
            TextBox(stringResource(R.string.wa_in_urdu), form.urdu, Language.UR, !sent, noText) { urdu = it }
            Hint(stringResource(if (form.long) R.string.wa_long else R.string.wa_one_language))
        }
    }
}

/** Room for some lines, in the direction and letters of the language that is typed. */
@Composable
private fun TextBox(label: String, text: String, language: Language, enabled: Boolean, wrong: Boolean, onChange: (String) -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    val urdu = language == Language.UR
    Text(label, style = MaterialTheme.typography.titleSmall)
    CompositionLocalProvider(LocalLayoutDirection provides if (urdu) LayoutDirection.Rtl else LayoutDirection.Ltr) {
        OutlinedTextField(
            text, { onChange(it.take(5000)) }, Modifier.fillMaxWidth().semantics { contentDescription = label }, enabled = enabled, isError = wrong, minLines = if (urdu) 3 else 4, shape = MaterialTheme.shapes.small,
            textStyle = TextStyle(color = RegisterColors.Ink, fontFamily = if (urdu) NotoNastaliq else HankenGrotesk, fontSize = 16.sp, lineHeight = if (urdu) 31.sp else 22.sp),
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
        )
    }
}

class SendNoticeActions(
    val kind: (AudienceType) -> Unit, val schoolClass: (SchoolClass) -> Unit, val section: (Section) -> Unit, val student: (StudentSummary) -> Unit, val send: () -> Unit, val edit: () -> Unit,
    val fix: (Fix, String, String?) -> Unit, val refresh: () -> Unit,
)

/** How many of those left out are shown before the text of the notice. */
private const val FIRST = 3

private enum class Ask { CLASS, SECTION, STUDENT, SEND }

private val AudienceType.label get() = when (this) {
    AudienceType.ALL -> R.string.wa_all_parents
    AudienceType.CLASS -> R.string.wa_one_class
    AudienceType.SECTION -> R.string.wa_one_section
    AudienceType.STUDENT -> R.string.wa_one_student
}

/** Who gets a notice, how many that are and who is left out and why; then it is sent. */
@Composable
fun SendNoticeScreen(state: SendNoticeState, school: String, admin: Boolean, act: SendNoticeActions, onBack: () -> Unit) {
    var asking by remember { mutableStateOf<Ask?>(null) }
    var risky by remember { mutableStateOf<Pair<StudentSummary, String?>?>(null) }
    var everyone by remember(state.audience) { mutableStateOf(false) }
    val notice = state.notice
    val preview = state.preview
    val count = preview?.counts?.willSend ?: 0
    // Said once: in place of the list when there is none, otherwise at the bottom.
    val failedList = state.failure != null && preview == null && state.audience != null
    SendPage(
        stringResource(R.string.wa_send_notice), stringResource(R.string.wa_on_whatsapp), onBack, notice != null, state.failure, act.refresh, state.message ?: state.failure.takeIf { notice != null && !failedList }, state.busy,
        footer = when {
            preview != null -> ({ PrimaryButton(if (count == 0) stringResource(R.string.wa_nobody) else pluralStringResource(R.plurals.wa_send_to, count, count), { asking = Ask.SEND }, Modifier.fillMaxWidth(), enabled = count > 0 && !state.loading && !state.unsure, loading = state.busy) })
            else -> null
        },
    ) {
        if (notice == null) return@SendPage
        // Who gets it and who does not stands first: below the text it would be off the screen.
        item { Who(state, admin, act.kind) { asking = it } }
        val shown: LazyListScope.() -> Unit = { item { Shown(notice, preview, school, act.edit) } }
        if (preview == null) {
            if (state.audience != null) item { Hint(if (state.failure != null) messageText(state.failure) else stringResource(R.string.wa_loading), Modifier.padding(16.dp)) }
            shown()
            return@SendPage
        }
        if (state.onPhone) item { OnPhone() }
        val c = preview.counts
        item {
            Fact(
                UiR.drawable.ic_students, if (count == 0) stringResource(R.string.wa_nobody) else pluralStringResource(R.plurals.wa_parents_get, count, count),
                listOfNotNull(
                    if (count > 0) inLanguages(c.ur, c.en) else null,
                    if (c.alreadySent > 0) pluralStringResource(R.plurals.wa_already_notice, c.alreadySent, c.alreadySent) else null,
                    if (c.sameFamily > 0) pluralStringResource(R.plurals.wa_same_family, c.sameFamily, c.sameFamily) else null,
                    if (c.students == 0) stringResource(R.string.wa_no_students) else null,
                ).joinToString("\n"),
            )
        }
        val troubles = state.troubles
        if (troubles.isNotEmpty()) {
            item { PartTitle(pluralStringResource(R.plurals.wa_left_out, troubles.size, troubles.size), RegisterColors.LightAmber, RegisterColors.Amber) }
            if (troubles.any { it.second.fix?.open(admin) == false }) item { AskAdmin() }
            items(if (everyone) troubles else troubles.take(FIRST), key = { it.first.student.id }) { (r, trouble) ->
                ChildRow(r.student.name, null, false, stringResource(R.string.wa_pair, sectionLabel(r.student.className, r.student.sectionName), stringResource(trouble.text)), RegisterColors.Amber) {
                    // Without its message, a failed one cannot be tried again from here.
                    val fix = trouble.fix?.takeIf { it.open(admin) && it != Fix.SEND_ANEW }
                    if (fix != null) FixButton(fix, r.student.name, !state.busy) { if (fix == Fix.RETRY_ANYWAY) risky = r.student to r.lastMessageId else act.fix(fix, r.student.id, r.lastMessageId) }
                }
            }
            if (!everyone && troubles.size > FIRST) item {
                TextButton({ everyone = true }, Modifier.padding(horizontal = 4.dp).heightIn(min = 48.dp)) { Text(stringResource(R.string.wa_show_all, troubles.size), style = MaterialTheme.typography.titleSmall) }
            }
        }
        shown()
    }
    val close = { asking = null }
    when (asking) {
        Ask.CLASS -> PickPanel(stringResource(R.string.wa_choose_class), close) { ChoiceGrid(state.classes.map { it.first }, { it.id == state.schoolClass?.id }, { "\u2066${it.name}\u2069" }) { act.schoolClass(it); close() } }
        Ask.SECTION -> PickPanel(stringResource(R.string.wa_choose_class), close) { ChoiceGrid(state.classes.flatMap { it.second }, { it.id == state.section?.id }, { it.label }) { act.section(it); close() } }
        Ask.STUDENT -> PickPanel(stringResource(R.string.wa_choose_student), close) {
            val list = state.students
            if (list.isNullOrEmpty()) Hint(stringResource(if (list == null) R.string.wa_loading else R.string.wa_no_students))
            else ChoiceGrid(list, { it.id == state.student?.id }, { it.name }, columns = 2) { act.student(it); close() }
        }
        Ask.SEND -> BottomPanel(close) {
            PanelTitle(pluralStringResource(R.plurals.wa_send_title, count, count))
            val left = state.troubles.size
            if (left > 0) Text(pluralStringResource(R.plurals.wa_left_out, left, left), color = RegisterColors.Amber, style = MaterialTheme.typography.titleSmall)
            Text(stringResource(R.string.wa_send_text), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyLarge)
            PrimaryButton(pluralStringResource(R.plurals.wa_send_yes, count, count), { close(); act.send() }, Modifier.fillMaxWidth())
            CancelButton(close)
        }
        null -> Unit
    }
    risky?.let { (s, message) -> AskAgain(s.name, { act.fix(Fix.RETRY_ANYWAY, s.id, message); risky = null }) { risky = null } }
}

@Composable
private fun Shown(notice: Notice, preview: NoticePreview?, school: String, onEdit: () -> Unit) = Column {
    val used = notice.languages
    var language by rememberSaveable { mutableStateOf(used.first()) }
    LaunchedEffect(used) { if (language !in used) language = used.first() }
    val asPdf = preview?.let { it.templateName == NoticePreviewTemplateName.SCHOOL_NOTICE_PDF } ?: notice.asPdf
    val (title, body) = notice.textIn(language)
    Column(Modifier.fillMaxWidth().background(RegisterColors.LightBlue).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(stringResource(R.string.wa_parents_will_get), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
        Languages(used, language) { language = it }
        Bubble(MessageTexts.notice(language, school, title, body, asPdf), language, if (!asPdf) null else if (language == Language.UR) "اطلاع.pdf" else "Notice.pdf")
        if (asPdf) Hint(stringResource(R.string.wa_long))
        if (notice.status != NoticeStatus.SENT) SecondaryButton(stringResource(R.string.wa_edit_notice), onEdit)
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** A teacher chooses among their own classes only; "everyone" and whole classes are for the admin. */
@Composable
private fun Who(state: SendNoticeState, admin: Boolean, onKind: (AudienceType) -> Unit, onAsk: (Ask) -> Unit) = Column {
    val kinds = if (admin) AudienceType.entries else listOf(AudienceType.SECTION, AudienceType.STUDENT)
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(stringResource(R.string.wa_who), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
        ChoiceGrid(kinds, { it == state.kind }, { stringResource(it.label) }, columns = 2, enabled = !state.busy, onChoose = onKind)
        when (state.kind) {
            AudienceType.CLASS -> PickField(stringResource(R.string.wa_class), state.schoolClass?.name?.let { "\u2066$it\u2069" }, enabled = !state.busy) { onAsk(Ask.CLASS) }
            AudienceType.SECTION, AudienceType.STUDENT -> Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PickField(stringResource(R.string.wa_section), state.section?.label, Modifier.weight(1f), !state.busy) { onAsk(Ask.SECTION) }
                if (state.kind == AudienceType.STUDENT) PickField(stringResource(R.string.wa_student), state.student?.name, Modifier.weight(1.4f), state.section != null && !state.busy) { onAsk(Ask.STUDENT) }
            }
            AudienceType.ALL -> Unit
            null -> Hint(stringResource(R.string.wa_choose_who))
        }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}
