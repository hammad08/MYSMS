package com.school.sms.core.database

import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiJson
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.FailureException
import com.school.sms.core.network.Fresh
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.all
import com.school.sms.core.network.api.Audience
import com.school.sms.core.network.api.AudienceType
import com.school.sms.core.network.api.DiaryApi
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.DiarySendRequest
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.MessagingApi
import com.school.sms.core.network.api.Notice
import com.school.sms.core.network.api.NoticePatch
import com.school.sms.core.network.api.NoticePreviewRequest
import com.school.sms.core.network.api.NoticeRecipientDisposition
import com.school.sms.core.network.api.NoticeSendRequest
import com.school.sms.core.network.api.NoticeStatus
import com.school.sms.core.network.api.NoticeTranslation
import com.school.sms.core.network.api.NoticeWrite
import com.school.sms.core.network.api.NoticesApi
import com.school.sms.core.network.api.PublishRequest
import com.school.sms.core.network.api.ResultRecipientBlocker
import com.school.sms.core.network.api.ResultSendPreviewRequest
import com.school.sms.core.network.api.ResultSendRequest
import com.school.sms.core.network.api.ResultsApi
import com.school.sms.core.network.apiCall
import java.time.Instant
import java.time.YearMonth
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString

@Serializable
internal data class LockBody(val section: String, val term: Int)

/** [shown]: what the person saw of each child whose parent should get the report: outcome and percentage. */
@Serializable
internal data class ReportsBody(val session: String, val section: String, val term: Int, val shown: Map<String, String>)

/** What a notice says, in one or two languages. */
@Serializable
data class NoticeText(val title: String, val body: String, val language: Language, val other: String? = null) {
    /** English is the notice and Urdu its translation, unless there is only Urdu. */
    private val translation get() = other?.let { NoticeTranslation(body = it) }
    fun toWrite(id: String) = NoticeWrite(title, body, language, translation?.let { Clearable(it) }, id = id)

    /** The server alone decides from the length whether it goes as a PDF; false lets a notice that was shortened go as text again. */
    fun toPatch() = NoticePatch(title, body, language, Clearable(translation), asPdf = false)
}

fun Notice.text() = NoticeText(title, body, language, translation?.body)

/** [before]: what an older notice said when it was opened; null for a new one. */
@Serializable
internal data class NoticeBody(val text: NoticeText, val before: NoticeText? = null)

/** [children]: everybody whose parent the person was told would get it. */
@Serializable
internal data class NoticeSendBody(val type: AudienceType, val ref: String?, val text: NoticeText, val children: Set<String>)

@Serializable
internal data class DiarySendBody(val section: String, val date: String, val lines: List<DiaryLine>)

val SendStep.needsPerson get() = state == ChangeState.REFUSED

/** Whether to try the same again makes sense: something else has to be done first, such as entering the missing marks. */
val SendStep.canTryAgain get() = needsPerson && problem in setOf("incomplete", "other")

/**
 * What should go to parents, and results that should be locked, while there is no internet. Everything else that was entered goes to the
 * school first. Then each step is compared with what the school has by then: parents get only what the person has seen. Sending the same
 * step twice does no harm, the server knows what a parent already has.
 */
@Singleton
class SendsStore @Inject constructor(
    private val dao: SendDao, private val changes: ChangeDao, private val session: SessionStore, private val scheduler: UploadScheduler,
    @Fresh private val exams: ExamsApi, @Fresh private val messages: MessagingApi, @Fresh private val notices: NoticesApi, @Fresh private val diary: DiaryApi,
    @Fresh private val results: ResultsApi, private val answers: AnswerDao,
) {
    private val uploading = Mutex()

    val steps: Flow<List<SendStep>> = session.forUser(dao::watch)

    suspend fun lock(section: String, term: Int, name: String) = keep(SendStep.LOCK, "$section:$term", name, ApiJson.encodeToString(LockBody(section, term)))

    /** [shown] by the id of the child, from [shownResult]. */
    suspend fun reports(session: String, section: String, term: Int, name: String, shown: Map<String, String>) {
        // Other children of the class may wait already: they still get theirs.
        val before = waiting(SendStep.REPORTS, "$section:$term")?.takeIf { it.state == ChangeState.WAITING }?.let { ApiJson.decodeFromString<ReportsBody>(it.body).shown }.orEmpty()
        keep(SendStep.REPORTS, "$section:$term", name, ApiJson.encodeToString(ReportsBody(session, section, term, before + shown)))
    }

    private suspend fun waiting(kind: String, item: String) = session.userId?.let { dao.steps(it) }.orEmpty().find { it.kind == kind && it.itemId == item }

    /** A notice that is new or was changed. [before]: what it said when it was opened. */
    suspend fun write(id: String, text: NoticeText, before: NoticeText?) {
        val waiting = waiting(SendStep.NOTICE, id)
        // Two changes on this phone are one: the school has seen neither.
        val first = if (waiting != null) ApiJson.decodeFromString<NoticeBody>(waiting.body).before else before
        keep(SendStep.NOTICE, id, text.title, ApiJson.encodeToString(NoticeBody(text, first)))
    }

    suspend fun notice(id: String, text: NoticeText, audience: Audience, name: String, children: Set<String>) =
        keep(SendStep.NOTICE_SEND, "$id:${audience.audienceType}:${audience.audienceRef?.value.orEmpty()}", name, ApiJson.encodeToString(NoticeSendBody(audience.audienceType, audience.audienceRef?.value, text, children)))

    suspend fun diary(section: String, date: String, name: String, lines: List<DiaryLine>) = keep(SendStep.DIARY, "$section:$date", name, ApiJson.encodeToString(DiarySendBody(section, date, lines)))

    private suspend fun keep(kind: String, item: String, name: String, body: String) {
        val user = session.userId ?: return
        dao.put(SendStep(user, "${UUID.randomUUID()}", kind, item, name, body, "${Instant.now()}"))
        scheduler.schedule()
    }

    /** Whether the school does not have this notice as it is on this phone. */
    suspend fun isWritten(id: String) = waiting(SendStep.NOTICE, id) != null

    /** One notice as it is on this phone. [known] is what the school has. */
    suspend fun notice(id: String, known: suspend () -> Notice): Notice = with(emptyList()).find { it.id == id } ?: with(listOf(known())).last()

    /** Notices with what was written on this phone in them. */
    suspend fun with(known: List<Notice>): List<Notice> {
        val me = session.me ?: return known
        val mine = dao.steps(me.id).filter { it.kind == SendStep.NOTICE }.associate { it.itemId to (ApiJson.decodeFromString<NoticeBody>(it.body) to it.at) }
        val new = mine.filterKeys { id -> known.none { it.id == id } }.filterValues { it.first.before == null }.map { (id, w) ->
            val (b, at) = w
            Notice(id, b.text.title, b.text.body, b.text.language, NoticeStatus.DRAFT, b.text.other?.let { NoticeTranslation(body = it) }, null, null, false, me.id, me.name, null, null, null, null, null, at, at)
        }
        return new + known.map { n -> mine[n.id]?.first?.text?.let { t -> n.copy(title = t.title, body = t.body, language = t.language, translation = t.other?.let { NoticeTranslation(body = it) }) } ?: n }
    }

    /** Without a new notice, sending it has no meaning either. */
    suspend fun drop(step: SendStep) {
        if (step.kind == SendStep.NOTICE) dao.steps(step.userId).filter { it.kind == SendStep.NOTICE_SEND && it.itemId.startsWith("${step.itemId}:") }.forEach { dao.remove(it.changeId) }
        dao.remove(step.changeId)
    }

    suspend fun again(step: SendStep) {
        dao.state(step.changeId, ChangeState.WAITING, null)
        scheduler.soon()
    }

    suspend fun resume() {
        val user = session.userId ?: return
        if (dao.steps(user).any { it.state == ChangeState.WAITING }) scheduler.schedule()
    }

    suspend fun upload(): UploadOutcome = uploading.withLock {
        val user = session.userId ?: return UploadOutcome.SIGNED_OUT
        for (step in dao.steps(user)) {
            if (step.state != ChangeState.WAITING || session.userId != user) continue
            // Dropped or held since the list was read.
            if (dao.steps(user).none { it.changeId == step.changeId } || isHeld(step)) continue
            val error = (apiCall { problemOf(step) }.also { r -> if (r is ApiResult.Success) if (r.value == null) dao.remove(step.changeId) else dao.state(step.changeId, ChangeState.REFUSED, r.value) } as? ApiResult.Failure)?.error ?: continue
            if (error.isSignedOut) return UploadOutcome.SIGNED_OUT
            if (error.isPassing) return UploadOutcome.OFFLINE
            dao.state(step.changeId, ChangeState.REFUSED, reason(error as ApiFailure.Refused))
        }
        return UploadOutcome.DONE
    }

    private fun reason(e: ApiFailure.Refused) = when (e.status) {
        403 -> "not_allowed"
        404 -> "gone"
        409 -> "changed"
        422 -> "incomplete"
        else -> "other"
    }

    /** What the step is about has to be at the school first, and what the school did not take needs a person first. */
    private suspend fun isHeld(s: SendStep): Boolean = when (s.kind) {
        SendStep.LOCK -> ApiJson.decodeFromString<LockBody>(s.body).let { marksWait(s.userId, it.section, it.term) }
        SendStep.REPORTS -> ApiJson.decodeFromString<ReportsBody>(s.body).let { marksWait(s.userId, it.section, it.term) }
        SendStep.DIARY -> ApiJson.decodeFromString<DiarySendBody>(s.body).let { changes.diaryOpen(s.userId, it.section, it.date) > 0 }
        SendStep.NOTICE_SEND -> dao.steps(s.userId).any { it.kind == SendStep.NOTICE && s.itemId.startsWith("${it.itemId}:") }
        else -> false
    }

    /** The third term adds up all three. */
    private suspend fun marksWait(user: String, section: String, term: Int) = changes.marksOpen(user, section, if (term == 3) 1 else term, term) > 0

    /** Does it. Null when it is done, else why a person has to look. */
    private suspend fun problemOf(s: SendStep): String? = when (s.kind) {
        SendStep.LOCK -> ApiJson.decodeFromString<LockBody>(s.body).let { exams.publishResults(PublishRequest(it.section, it.term)); readBack(s.userId, it); null }
        SendStep.REPORTS -> reports(ApiJson.decodeFromString(s.body))
        SendStep.NOTICE -> write(s.itemId, ApiJson.decodeFromString(s.body))
        SendStep.NOTICE_SEND -> send(s.itemId.substringBefore(':'), ApiJson.decodeFromString(s.body))
        else -> send(ApiJson.decodeFromString<DiarySendBody>(s.body))
    }

    /** The results on the phone still say that they are not locked, and so would a page printed from them. */
    private suspend fun readBack(user: String, b: LockBody) {
        answers.dropChildResults(user) // those of the class serve for them
        val r = apiCall {
            // The third term locks all three.
            for (term in if (b.term == 3) 1..3 else b.term..b.term) results.getSectionResults(b.section, term)
            exams.listTermStatus(b.section)
        }
        if (r is ApiResult.Failure) answers.drop(user, Keeper.KEPT + b.section) // read ahead again later
    }

    private suspend fun reports(b: ReportsBody): String? {
        val now = messages.previewResultMessages(ResultSendPreviewRequest(b.session, b.section, b.term))
        val children = now.recipients.filter { it.student.id in b.shown }
        if (children.any { ResultRecipientBlocker.INCOMPLETE_MARKS in it.blockers || ResultRecipientBlocker.SECTION_INCOMPLETE in it.blockers }) return "incomplete"
        // Somebody left the class, or a mark was corrected at the school: nobody has seen this result.
        if (children.size != b.shown.size || children.any { shownResult(it.outcome.value, it.percentage) != b.shown[it.student.id] }) return "changed"
        // Those who have it already are left out. Parents who cannot be messaged by now are recorded by the server as not sent, with the reason.
        val left = children.filter { ResultRecipientBlocker.ALREADY_SENT !in it.blockers && ResultRecipientBlocker.SEND_FAILED !in it.blockers }.map { it.student.id }
        if (left.isNotEmpty()) messages.sendResultMessages(ResultSendRequest(b.session, b.section, b.term, Clearable(left), confirmLock = true))
        return null
    }

    private suspend fun write(id: String, b: NoticeBody): String? {
        if (b.before == null) {
            // The answer may have been lost, and the text changed on the phone since.
            if (notices.createNotice(b.text.toWrite(id)).text() != b.text) notices.updateNotice(id, b.text.toPatch())
            return null
        }
        val now = notices.getNotice(id)
        if (now.text() == b.text) return null
        if (now.text() != b.before || now.status == NoticeStatus.SENT) return "changed"
        notices.updateNotice(id, b.text.toPatch())
        return null
    }

    private suspend fun send(id: String, b: NoticeSendBody): String? {
        if (notices.getNotice(id).text() != b.text) return "changed"
        suspend fun audience() = notices.previewNoticeAudience(id, NoticePreviewRequest(b.type, b.ref?.let { Clearable(it) }))
        val now = audience()
        // Fewer parents than shown is fine, more is not.
        if (now.recipients.any { it.disposition == NoticeRecipientDisposition.WILL_SEND && it.student.id !in b.children }) return "changed"
        if (now.counts.willSend == 0) return null
        val r = apiCall { notices.sendNotice(id, NoticeSendRequest(Audience(b.type, b.ref?.let { Clearable(it) }), now.counts.willSend)) }
        val e = (r as? ApiResult.Failure)?.error ?: return null
        // The connection repeats a request by itself when it breaks. The school then says no to the second one, although the first one went out.
        if (e is ApiFailure.Refused && e.status == 409 && audience().counts.willSend == 0) return null
        throw FailureException(e)
    }

    private suspend fun send(b: DiarySendBody): String? {
        val now = diary.month(b.section, YearMonth.parse(b.date.take(7))).find { it.date == b.date } ?: return "gone"
        if (now.lines.associateBy { it.subjectId }.mapValues { it.value.homework() } != b.lines.associateBy { it.subjectId }.mapValues { it.value.homework() }) return "changed"
        diary.sendDiary(now.id, DiarySendRequest(version = now.version))
        return null
    }
}

/** How [SendsStore] compares a result with the one that was shown. */
fun shownResult(outcome: String?, percentage: String?) = "$outcome $percentage"

/** The answer of the server, or what [offline] makes of what is on the phone when there is none. Null from [offline]: not enough is on the phone. */
suspend fun <T : Any> orOffline(online: suspend () -> T, offline: suspend () -> T?): T = when (val r = apiCall(online)) {
    is ApiResult.Success -> r.value
    is ApiResult.Failure -> (if (r.error.isPassing) offline() else null) ?: throw FailureException(r.error)
}
