package com.school.sms.feature.whatsapp

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.Keeper
import com.school.sms.core.database.NoticeText
import com.school.sms.core.database.SendsStore
import com.school.sms.core.database.isPassing
import com.school.sms.core.database.orOffline
import com.school.sms.core.database.text
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.FailureException
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.all
import com.school.sms.core.network.api.Audience
import com.school.sms.core.network.api.AudienceType
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Message
import com.school.sms.core.network.api.MessageBatchSummary
import com.school.sms.core.network.api.MessageKind
import com.school.sms.core.network.api.MessagingApi
import com.school.sms.core.network.api.Notice
import com.school.sms.core.network.api.NoticePreview
import com.school.sms.core.network.api.NoticePreviewRequest
import com.school.sms.core.network.api.NoticeRecipientDisposition
import com.school.sms.core.network.api.NoticeSendRequest
import com.school.sms.core.network.api.NoticeStatus
import com.school.sms.core.network.api.NoticesApi
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.currentClasses
import com.school.sms.core.network.fromPhone
import com.school.sms.core.ui.page.PageViewModel
import com.school.sms.core.ui.page.textFor
import dagger.hilt.android.lifecycle.HiltViewModel
import java.util.UUID
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

const val NOTICE_ID = "noticeId"
const val NEW_NOTICE = "new"

/** An admin, or a teacher whom an admin allowed to send. */
internal val Me.maySendNotices get() = role == Role.ADMIN || "notices.send_scoped" in permissions
internal val Me.maySendResults get() = role == Role.ADMIN || "results.send_scoped" in permissions
/** The status screen shows results, notices and the diary; the server answers only what this person may send. */
internal val Me.maySendAnything get() = role == Role.ADMIN || permissions.any { it.endsWith(".send_scoped") }


/** [batches] is every send that this person may see, with how it is doing. [sent] is what a teacher wrote and an admin sent to others, or all that went out if the teacher may not send. */
data class NoticeList(val drafts: List<Notice>, val fromOthers: List<Notice> = emptyList(), val batches: List<MessageBatchSummary> = emptyList(), val more: Boolean = false, val sent: List<Notice> = emptyList())

@HiltViewModel
class NoticesViewModel @Inject constructor(private val api: NoticesApi, private val messages: MessagingApi, private val session: SessionStore, private val sends: SendsStore) : PageViewModel<NoticeList>() {
    private var pages = 1

    override suspend fun fetch(): NoticeList = coroutineScope {
        val me = session.me
        val drafts = async { sends.with(list(NoticeStatus.DRAFT)) }
        if (me?.role == Role.ADMIN) {
            // The Messages tab: result cards, notices and the diary together.
            val shown = (1..pages).map { messages.listMessageBatches(it, Keeper.BATCHES) }
            val (own, others) = drafts.await().partition { it.createdBy == me.id }
            NoticeList(own, others, shown.flatMap { it.data }.distinctBy { it.id }, shown.last().pagination.totalPages > pages)
        } else {
            val shown = if (me?.maySendNotices == true) (1..pages).map { messages.listMessageBatches(it, Keeper.BATCHES, MessageKind.NOTICE) } else emptyList()
            val batches = shown.flatMap { it.data }.distinctBy { it.id }
            val more = shown.isNotEmpty() && shown.last().pagination.totalPages > pages
            val listed = batches.mapNotNull { it.ref.text("notice_id") }.toSet()
            // What is on a later page is not missing.
            NoticeList(drafts.await(), batches = batches, more = more, sent = if (more) emptyList() else list(NoticeStatus.SENT).filter { it.id !in listed })
        }
    }

    private suspend fun list(status: NoticeStatus) = all({ api.listNotices(it, 200, status) }, { it.data }, { it.pagination })

    fun more() {
        pages++
        refresh()
    }
}

/** What is typed: one title, and the text in one or both languages. */
data class NoticeForm(val title: String = "", val english: String = "", val urdu: String = "") {
    val complete get() = title.isNotBlank() && (english.isNotBlank() || urdu.isNotBlank())
    val long get() = maxOf(MessageTexts.singleLine(english).length, MessageTexts.singleLine(urdu).length) > MessageTexts.LONGEST_TEXT
}

internal fun formOf(n: Notice): NoticeForm {
    val other = n.translation?.body.orEmpty()
    return if (n.language == Language.UR) NoticeForm(n.title, other, n.body) else NoticeForm(n.title, n.body, other)
}

/** English is the notice and Urdu its translation, unless there is only Urdu. */
private val NoticeForm.language get() = if (english.isBlank()) Language.UR else Language.EN
private val NoticeForm.body get() = (if (language == Language.UR) urdu else english).trim()
internal fun NoticeForm.text() = NoticeText(title.trim(), body, language, urdu.trim().takeIf { language == Language.EN && it.isNotEmpty() })

/** [notice] is null while nothing is saved yet. */
data class Draft(val notice: Notice?)

/** The notice as the server has it, or as it was in the list when this phone last saw that. */
private suspend fun NoticesApi.known(id: String): Notice = orOffline({ getNotice(id) }) { fromPhone { listNotices(1, 200, NoticeStatus.DRAFT) }?.data?.find { it.id == id } }

@HiltViewModel
class WriteNoticeViewModel @Inject constructor(private val saved: SavedStateHandle, private val api: NoticesApi, private val sends: SendsStore) : PageViewModel<Draft>() {
    override val phoneFirst get() = false

    private val id get() = saved.get<String>(NOTICE_ID)?.takeIf { it != NEW_NOTICE }

    override suspend fun fetch() = Draft(id?.let { id -> sends.notice(id) { api.known(id) } })

    /**
     * Saves only what changed; [then] gets the id of the notice. Once saved, a second save changes the same notice. A new one has its id
     * from here, so that it stays one notice when an answer is lost. Without an answer the text waits on the phone.
     */
    fun save(form: NoticeForm, then: (String) -> Unit) {
        val old = state.value.data?.notice
        if (old != null && formOf(old) == form) return then(old.id)
        change(conflict = R.string.wa_notice_was_sent, then = { then(id!!) }) {
            val known = id
            val notice = known ?: "${UUID.randomUUID()}"
            val later: suspend () -> Unit = { sends.write(notice, form.text(), old?.text()) }
            if (sends.isWritten(notice)) later()
            else orOffline({ if (known == null) api.createNotice(form.text().toWrite(notice)) else api.updateNotice(notice, form.text().toPatch()); Unit }, later)
            saved[NOTICE_ID] = notice
        }
    }
}

/** [preview] always belongs to the chosen audience; null until that is complete and the server has answered. */
data class SendNoticeState(
    val notice: Notice? = null,
    val classes: List<Pair<SchoolClass, List<Section>>> = emptyList(),
    val kind: AudienceType? = null,
    val schoolClass: SchoolClass? = null,
    val section: Section? = null,
    /** The children of [section], to choose from. */
    val students: List<StudentSummary>? = null,
    val student: StudentSummary? = null,
    val preview: NoticePreview? = null,
    val failed: Map<String, Message> = emptyMap(),
    val loading: Boolean = true,
    @StringRes val failure: Int? = null,
    val busy: Boolean = false,
    @StringRes val message: Int? = null,
    /** The answer to a send was lost and the list could not be read since. Nothing can be sent while it may be wrong. */
    val unsure: Boolean = false,
    /** [preview] was worked out on the phone: the server cannot be reached, or does not have this text yet. What is sent waits. */
    val onPhone: Boolean = false,
) {
    val audience: Audience? get() = when (kind) {
        null -> null
        AudienceType.ALL -> Audience(kind)
        AudienceType.CLASS -> schoolClass?.let { Audience(kind, Clearable(it.id)) }
        AudienceType.SECTION -> section?.let { Audience(kind, Clearable(it.id)) }
        AudienceType.STUDENT -> student?.let { Audience(kind, Clearable(it.id)) }
    }
    val troubles get() = preview?.recipients.orEmpty().mapNotNull { r -> r.trouble(r.lastMessageId?.let(failed::get))?.let { r to it } }
}

/** Nobody is left to send to, because they have it or it is on its way. */
private val NoticePreview.allHaveIt get() = counts.willSend == 0 && counts.alreadySent > 0 && counts.sendFailed == 0

@HiltViewModel
class SendNoticeViewModel @Inject constructor(
    saved: SavedStateHandle, private val api: NoticesApi, private val messages: MessagingApi, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi,
    private val students: StudentsApi, private val phone: PhonePreviews, private val sends: SendsStore,
) : ViewModel() {
    private val id = saved.get<String>(NOTICE_ID)!!
    private val _state = MutableStateFlow(SendNoticeState())
    val state: StateFlow<SendNoticeState> = _state.asStateFlow()
    private var loading: Job? = null

    /** When the screen comes back: the notice may have been edited, or a number corrected. */
    fun refresh() = load(again = true)

    fun kind(kind: AudienceType) = choose {
        // Whoever has one class need not choose it.
        val only = classes.flatMap { it.second }.singleOrNull()
        copy(kind = kind, section = section ?: only.takeIf { kind == AudienceType.SECTION || kind == AudienceType.STUDENT })
    }
    fun schoolClass(c: SchoolClass) = choose { copy(schoolClass = c) }
    fun section(s: Section) = choose { if (s.id == section?.id) this else copy(section = s, students = null, student = null) }
    fun student(s: StudentSummary) = choose { copy(student = s) }

    private fun choose(change: SendNoticeState.() -> SendNoticeState) {
        if (_state.value.busy) return
        _state.update { it.change().copy(preview = null, failed = emptyMap(), message = null, unsure = false) }
        load()
    }

    private fun load(again: Boolean = false) {
        if (_state.value.busy) return
        loading?.cancel()
        _state.update { it.copy(loading = true, failure = null) }
        loading = viewModelScope.launch {
            var failure = (apiCall { read(again) } as? ApiResult.Failure)?.error
            _state.update { it.copy(loading = false, failure = failure?.let(::textFor)) }
            while (failure != null && _state.value.unsure) {
                delay(READ_AGAIN_MS)
                failure = (apiCall { read(again = true) } as? ApiResult.Failure)?.error
                if (failure == null) _state.update { it.copy(failure = null) }
            }
        }
    }

    /** While it is not known whether a send arrived, only the server can tell. */
    private suspend fun read(again: Boolean = false, mayUsePhone: Boolean = !_state.value.unsure) = coroutineScope {
        if (again || _state.value.notice == null) {
            val notice = async { sends.notice(id) { api.known(id) } }
            val rooms = async { _state.value.classes.ifEmpty { currentClasses(sessions, classes, sections) } }
            val (n, r) = notice.await() to rooms.await()
            _state.update { it.copy(notice = n, classes = r) }
        }
        val s = _state.value
        if (s.kind == AudienceType.STUDENT && s.section != null && s.students == null) {
            val list = all({ students.listStudents(it, 200, sectionId = s.section.id) }, { it.data }, { it.pagination }).sortedBy { it.rollNo ?: Int.MAX_VALUE }
            _state.update { it.copy(students = list) }
        }
        val audience = _state.value.audience ?: return@coroutineScope
        val own: suspend () -> NoticePreview = { phone.notice(_state.value.notice!!, audience) }
        var onPhone = mayUsePhone && sends.isWritten(id)
        val preview = if (onPhone) own() else when (val r = apiCall { api.previewNoticeAudience(id, NoticePreviewRequest(audience.audienceType, audience.audienceRef)) }) {
            is ApiResult.Success -> r.value
            is ApiResult.Failure -> if (mayUsePhone && r.error.isPassing) own().also { onPhone = true } else throw FailureException(r.error)
        }
        val failed = if (preview.recipients.any { it.disposition == NoticeRecipientDisposition.SEND_FAILED }) messages.failed(MessageKind.NOTICE) else emptyMap()
        _state.update { it.copy(preview = preview, onPhone = onPhone, failed = failed, unsure = false, message = if (it.unsure) (if (preview.allHaveIt) R.string.wa_all_have_notice else R.string.wa_no_answer) else it.message) }
    }

    /** Sends the text that is shown to exactly as many parents as the preview shows. The server refuses when the number changed. [then] gets the batch, or null when it waits for internet. */
    fun send(then: (String?) -> Unit) {
        val s = _state.value
        val count = s.preview?.counts?.willSend ?: return
        if (count == 0 || s.unsure) return
        change(R.string.wa_notice_changed, sending = true) {
            val later: suspend () -> (() -> Unit) = {
                val to = s.audience!!
                val label = when (to.audienceType) { AudienceType.ALL -> null; AudienceType.CLASS -> s.schoolClass?.name; AudienceType.SECTION -> s.section?.label; AudienceType.STUDENT -> s.student?.name }
                val told = s.preview.recipients.filter { it.disposition == NoticeRecipientDisposition.WILL_SEND || it.disposition == NoticeRecipientDisposition.SAME_FAMILY }.map { it.student.id }.toSet()
                sends.notice(id, s.notice!!.text(), to, listOfNotNull(s.notice.title, label).joinToString(", "), told);
                { then(null) }
            }
            if (s.onPhone) return@change later()
            val now = when (val r = apiCall { api.getNotice(id) }) {
                is ApiResult.Success -> r.value
                is ApiResult.Failure -> if (r.error.isPassing) return@change later() else throw FailureException(r.error) // nothing was sent yet
            }
            if (formOf(now) != s.notice?.let(::formOf)) return@change null
            val sent = api.sendNotice(id, NoticeSendRequest(s.audience, count));
            { then(sent.batchId) }
        }
    }

    fun retry(message: String) = change(R.string.wa_retry_refused) { messages.retryMessage(message); {} }

    /** Whatever happened, the preview is read again, so that it shows who has the notice. [call] returns what to do after a success, or null when it did nothing because something changed. */
    private fun change(@StringRes refused: Int, sending: Boolean = false, call: suspend () -> (() -> Unit)?) {
        if (_state.value.busy) return
        loading?.cancel()
        _state.update { it.copy(busy = true, loading = false, message = null) }
        viewModelScope.launch {
            val r = apiCall { call() }
            val done = (r as? ApiResult.Success)?.value
            val error = (r as? ApiResult.Failure)?.error
            val lost = error != null && !error.refused
            val again = apiCall { read(again = true, mayUsePhone = !lost) }
            _state.update {
                val message = when {
                    done != null -> null
                    lost && again is ApiResult.Failure -> R.string.wa_no_answer_wait
                    sending && error != null && it.preview?.allHaveIt == true -> R.string.wa_all_have_notice
                    lost -> R.string.wa_no_answer
                    error is ApiFailure.Refused && error.status == 403 -> textFor(error)
                    else -> refused
                }
                it.copy(busy = false, message = message, unsure = lost && again is ApiResult.Failure)
            }
            if (_state.value.unsure) load(again = true)
            done?.invoke()
        }
    }
}
