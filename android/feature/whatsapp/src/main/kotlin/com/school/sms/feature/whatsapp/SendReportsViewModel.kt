package com.school.sms.feature.whatsapp

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.SendsStore
import com.school.sms.core.database.isPassing
import com.school.sms.core.database.shownResult
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.FailureException
import com.school.sms.core.network.all
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.Message
import com.school.sms.core.network.api.MessageKind
import com.school.sms.core.network.api.MessageStatus
import com.school.sms.core.network.api.MessagingApi
import com.school.sms.core.network.api.ResultRecipient
import com.school.sms.core.network.api.ResultRecipientBlocker
import com.school.sms.core.network.api.ResultRecipientResultStatus
import com.school.sms.core.network.api.ResultSendPreview
import com.school.sms.core.network.api.ResultSendPreviewRequest
import com.school.sms.core.network.api.ResultSendRequest
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.of
import com.school.sms.core.ui.page.textFor
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

private const val SECTION_ID = "sectionId"
private const val TERM = "term"

/** Between two tries to read a list after the answer to a send was lost. */
internal const val READ_AGAIN_MS = 3_000L

/** [preview] always belongs to the chosen session, class and term; it is null until all three are chosen and the server has answered. */
data class SendReportsState(
    val sessions: List<Session> = emptyList(),
    val session: Session? = null,
    val sections: List<Section> = emptyList(),
    val section: Section? = null,
    val term: Int? = null,
    val preview: ResultSendPreview? = null,
    /** Failed messages by their id. */
    val failed: Map<String, Message> = emptyMap(),
    /** Children whose tick was taken away. */
    val off: Set<String> = emptySet(),
    /** The second step: what goes out, before it does. */
    val checking: Boolean = false,
    val loading: Boolean = true,
    @StringRes val failure: Int? = null,
    val busy: Boolean = false,
    @StringRes val message: Int? = null,
    /** Children named in a send whose answer was lost, until the list has been read again. Nothing can be sent while the list may be wrong. */
    val unsure: Set<String>? = null,
    /** [preview] was worked out on the phone: the server cannot be reached. What is sent waits. */
    val onPhone: Boolean = false,
) {
    val ready: List<ResultRecipient> get() = preview?.recipients.orEmpty().filter { it.selectable }
    val chosen get() = ready.filter { it.student.id !in off }
    val troubles get() = preview?.recipients.orEmpty().mapNotNull { r -> r.trouble(r.lastMessageId?.let(failed::get))?.let { r to it } }
    val alreadySent get() = preview?.recipients.orEmpty().filter { ResultRecipientBlocker.ALREADY_SENT in it.blockers && ResultRecipientBlocker.INCOMPLETE_MARKS !in it.blockers }

    /** Complete children who wait for the marks of others: a term is sent only when the whole class is complete. */
    val classIncomplete get() = preview?.recipients.orEmpty().any { ResultRecipientBlocker.SECTION_INCOMPLETE in it.blockers || ResultRecipientBlocker.INCOMPLETE_MARKS in it.blockers } && ready.isEmpty()
}

private val CONTACT = setOf(ResultRecipientBlocker.NO_CONSENT, ResultRecipientBlocker.INVALID_NUMBER, ResultRecipientBlocker.OPTED_OUT_STOP)

/**
 * The children to name in a send: those ticked, and those whose parent cannot be messaged, whom the server records as not sent
 * with the reason. Naming them all, not "everyone", means that nobody goes out who was not on the screen.
 */
internal fun SendReportsState.toSend(): List<String> = preview?.recipients.orEmpty().filter { r ->
    r.selectable && r.student.id !in off || r.resultStatus == ResultRecipientResultStatus.COMPLETE && r.blockers.isNotEmpty() && CONTACT.containsAll(r.blockers)
}.map { it.student.id }

/** Whether each of these children's parents has the report now, or it is on its way. */
private fun ResultSendPreview.allHaveIt(ids: Set<String>) = ids.isNotEmpty() && recipients.filter { it.student.id in ids }.let { r -> r.size == ids.size && r.all { ResultRecipientBlocker.ALREADY_SENT in it.blockers } }

/** What the check step says of these children. */
private fun ResultSendPreview.promise(ids: List<String>) = willLockOnSend to recipients.filter { it.student.id in ids }.associate { it.student.id to listOf(it.student.name, it.selectable, it.percentage, it.outcome, it.language, it.recipientMasked) }

@HiltViewModel
class SendReportsViewModel @Inject constructor(
    saved: SavedStateHandle, private val messages: MessagingApi, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi, private val phone: PhonePreviews, private val sends: SendsStore,
) : ViewModel() {
    /** The class to start with, when the screen was opened from its results. */
    private var first: String? = saved[SECTION_ID]
    private val _state = MutableStateFlow(SendReportsState(term = saved.get<String>(TERM)?.toIntOrNull()))
    val state: StateFlow<SendReportsState> = _state.asStateFlow()
    private var loading: Job? = null

    /** When the screen comes back, perhaps after a number was corrected. What is shown stays until there is an answer. */
    fun refresh() = load()

    fun session(session: Session) { if (session.id != _state.value.session?.id) choose { copy(session = session, sections = emptyList(), section = null) } }
    fun section(section: Section) { if (section.id != _state.value.section?.id) choose { copy(section = section) } }
    fun term(term: Int) { if (term != _state.value.term) choose { copy(term = term) } }
    fun toggle(id: String) = _state.update { it.copy(off = if (id in it.off) it.off - id else it.off + id) }
    fun all(on: Boolean) = _state.update { s -> s.copy(off = if (on) emptySet() else s.ready.map { it.student.id }.toSet()) }
    fun check(on: Boolean) = _state.update { if (it.busy) it else it.copy(checking = on && it.chosen.isNotEmpty(), message = null) }

    private fun choose(change: SendReportsState.() -> SendReportsState) {
        if (_state.value.busy) return
        _state.update { it.change().copy(preview = null, failed = emptyMap(), off = emptySet(), checking = false, message = null, unsure = null) }
        load()
    }

    private fun load() {
        if (_state.value.busy) return
        loading?.cancel()
        _state.update { it.copy(loading = true, failure = null) }
        loading = viewModelScope.launch {
            var failure = (apiCall { read() } as? ApiResult.Failure)?.error
            _state.update { it.copy(loading = false, failure = failure?.let(::textFor)) }
            // After a lost answer the list is read until the server is back: it still shows the reports as not sent.
            while (failure != null && _state.value.unsure != null) {
                delay(READ_AGAIN_MS)
                failure = (apiCall { read() } as? ApiResult.Failure)?.error
                if (failure == null) _state.update { it.copy(failure = null) }
            }
        }
    }

    /** While it is not known whether a send arrived, only the server can tell. */
    private suspend fun read(mayUsePhone: Boolean = _state.value.unsure == null) {
        if (_state.value.session == null) {
            val all = sessions.all()
            _state.update { it.copy(sessions = all, session = all.find { s -> s.isCurrent } ?: all.firstOrNull()) }
        }
        val session = _state.value.session ?: return
        if (_state.value.sections.isEmpty()) {
            val list = classes.all(session.id)
            val rooms = if (list.isEmpty()) emptyMap() else sections.of(list).groupBy { it.classId }
            val all = list.flatMap { c -> rooms[c.id].orEmpty() }
            _state.update { it.copy(sections = all, section = it.section ?: all.find { s -> s.id == first }) }
            first = null
        }
        val s = _state.value
        val section = s.section ?: return
        val term = s.term ?: return
        var onPhone = false
        val preview = when (val r = apiCall { messages.previewResultMessages(ResultSendPreviewRequest(session.id, section.id, term)) }) {
            is ApiResult.Success -> r.value
            is ApiResult.Failure -> (if (mayUsePhone && r.error.isPassing) phone.reports(section.id, term) else null)?.also { onPhone = true } ?: throw FailureException(r.error)
        }
        val failed = if (preview.recipients.any { ResultRecipientBlocker.SEND_FAILED in it.blockers }) messages.failed(MessageKind.RESULT) else emptyMap()
        _state.update { now -> now.copy(preview = preview, onPhone = onPhone, failed = failed, unsure = null, message = now.unsure?.let { sent -> if (preview.allHaveIt(sent)) R.string.wa_all_have_it else R.string.wa_no_answer } ?: now.message).let { it.copy(checking = it.checking && it.chosen.isNotEmpty()) } }
    }

    /** Sends what the check step shows, unless a result or number changed since; [then] gets the batch, or null when it waits for internet. Whatever goes wrong, the list is read again first, so that it shows who has the report. */
    fun send(then: (String?) -> Unit) {
        val s = _state.value
        val preview = s.preview ?: return
        if (s.chosen.isEmpty() || !s.checking || s.unsure != null) return
        change({ then(it.takeIf { it != WAITS }) }, sent = s.chosen.map { it.student.id }.toSet()) {
            suspend fun later(): String {
                val shown = preview.recipients.filter { it.student.id in s.toSend() }.associate { it.student.id to shownResult(it.outcome.value, it.percentage) }
                sends.reports(s.session!!.id, preview.sectionId, preview.termNo, s.section!!.label, shown)
                return WAITS
            }
            if (s.onPhone) return@change later()
            val now = when (val r = apiCall { messages.previewResultMessages(ResultSendPreviewRequest(s.session!!.id, preview.sectionId, preview.termNo)) }) {
                is ApiResult.Success -> r.value
                is ApiResult.Failure -> if (r.error.isPassing) return@change later() else throw FailureException(r.error) // nothing was sent yet
            }
            if (now.promise(s.toSend()) != preview.promise(s.toSend())) null
            else messages.sendResultMessages(ResultSendRequest(s.session!!.id, preview.sectionId, preview.termNo, Clearable(s.toSend()), confirmLock = preview.willLockOnSend)).batchId
        }
    }

    fun retry(message: String) = change({}, R.string.wa_retry_refused) { messages.retryMessage(message).id }

    /** [call] returns null when it sent nothing because something changed. */
    private fun change(then: (String) -> Unit, @StringRes refused: Int = R.string.wa_results_changed, sent: Set<String> = emptySet(), call: suspend () -> String?) {
        if (_state.value.busy) return
        loading?.cancel()
        _state.update { it.copy(busy = true, loading = false, message = null) }
        viewModelScope.launch {
            val r = apiCall { call() }
            val done = (r as? ApiResult.Success)?.value
            val error = (r as? ApiResult.Failure)?.error
            val lost = error != null && !error.refused
            val again = if (done == null || refused == R.string.wa_retry_refused) apiCall { read(mayUsePhone = !lost) } else null
            _state.update { s ->
                val message = when {
                    done != null -> null
                    lost && again is ApiResult.Failure -> R.string.wa_no_answer_wait
                    sent.isNotEmpty() && s.preview?.allHaveIt(sent) == true -> R.string.wa_all_have_it
                    lost -> R.string.wa_no_answer
                    error is ApiFailure.Refused && error.status == 403 -> textFor(error)
                    else -> refused
                }
                s.copy(busy = false, checking = s.checking && done != null, message = message, unsure = sent.takeIf { lost && again is ApiResult.Failure })
            }
            if (_state.value.unsure != null) load()
            done?.let(then)
        }
    }
}

/** In place of a batch: it goes when there is internet. */
private const val WAITS = ""

/** The server looked at it and said no, so nothing was sent. Without that, it may have been. */
internal val ApiFailure.refused get() = this is ApiFailure.Refused && status in 400..499

internal suspend fun MessagingApi.failed(kind: MessageKind): Map<String, Message> =
    all({ listMessages(it, 200, status = MessageStatus.FAILED, kind = kind) }, { it.data }, { it.pagination }).associateBy { it.id }
