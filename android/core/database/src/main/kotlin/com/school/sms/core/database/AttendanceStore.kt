package com.school.sms.core.database

import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.AttendanceApi
import com.school.sms.core.network.api.AttendanceConflictPage
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.CorrectionRequest
import com.school.sms.core.network.api.SyncItem
import com.school.sms.core.network.api.SyncRequest
import com.school.sms.core.network.api.SyncResult
import com.school.sms.core.network.apiCall
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

data class Child(val studentId: String, val rollNo: Int?, val name: String, val known: KnownEntry?, val waiting: WaitingEntry?)

/** One class on one day, as far as this phone knows. [saved]: the server counts the day as taken. */
data class ClassDay(val children: List<Child>, val saved: Boolean)

enum class UploadOutcome { DONE, OFFLINE, SIGNED_OUT }

/** Asks the phone to upload once there is internet, also when the app is closed. */
fun interface UploadScheduler {
    fun schedule()
}

/**
 * Attendance on this phone. Saving always works, without internet too; the entries wait here until [upload] has an answer for
 * them. The server's rules decide: the first entry of a child and day stays, and an upload may be repeated.
 */
@Singleton
class AttendanceStore @Inject constructor(
    private val dao: AttendanceDao,
    private val api: AttendanceApi,
    private val session: SessionStore,
    private val scheduler: UploadScheduler,
    private val device: DeviceId,
) {
    private val uploading = Mutex()

    @OptIn(ExperimentalCoroutinesApi::class)
    val waiting: Flow<List<WaitingEntry>> = session.state.map { (it as? SessionState.SignedIn)?.me?.id }.distinctUntilChanged()
        .flatMapLatest { user -> if (user == null) flowOf(emptyList()) else dao.watchAll(user) }

    /** The classes the person may mark, from the last time there was internet. */
    suspend fun sections(): List<SectionRow> = session.userId?.let { dao.sections(it) }.orEmpty()

    suspend fun loadDayStatus(date: String? = null): ApiResult<AttendanceDayStatus> {
        val user = session.userId
        return apiCall { api.getAttendanceStatus(date) }.also { r ->
            // Only today's answer is the list to keep: another day may lie in an older session with other classes.
            if (r is ApiResult.Success && date == null && user != null) {
                dao.replaceSections(user, r.value.sections.mapIndexed { i, s -> SectionRow(user, s.sectionId, i, s.className, s.sectionName) })
            }
        }
    }

    /** What the phone knows, without asking the server. Null when it has never seen the class list. */
    suspend fun day(section: String, date: String): ClassDay? {
        val user = session.userId ?: return null
        val roster = dao.roster(user, section).ifEmpty { return null }
        val known = dao.known(user, section, date).associateBy { it.studentId }
        val waiting = dao.waiting(user, section, date).associateBy { it.studentId }
        return ClassDay(roster.map { Child(it.studentId, it.rollNo, it.name, known[it.studentId], waiting[it.studentId]) }, dao.isSaved(user, section, date))
    }

    /** Asks the server and keeps the answer. Returns why it failed, or null. */
    suspend fun refreshDay(section: String, date: String): ApiFailure? {
        val user = session.userId ?: return null
        val review = when (val r = apiCall { api.getAttendanceReview(section, date) }) {
            is ApiResult.Failure -> return r.error
            is ApiResult.Success -> r.value
        }
        val children = review.unscanned.map { Triple(it.student.id, it.student.rollNo, it.student.name) } +
            review.scanned.map { Triple(it.studentId, it.rollNo, it.studentName) }
        val roster = children.sortedWith(compareBy({ it.second ?: Int.MAX_VALUE }, { it.third }))
            .mapIndexed { i, (id, roll, name) -> RosterRow(user, section, id, i, roll, name) }
        val known = review.scanned.map { KnownEntry(user, it.studentId, date, section, it.id, it.status, it.markedAt) }
        dao.replaceDay(user, section, date, roster, known, review.saved)
        return null
    }

    /** Keeps entries on the phone and has them uploaded. An entry saved before with the same status keeps its id. */
    suspend fun save(section: String, date: String, entries: Map<Child, AttendanceStatus>, at: Instant) {
        val user = session.userId ?: return
        val before = dao.waiting(user, section, date).associateBy { it.studentId }
        dao.putWaiting(
            entries.map { (child, status) ->
                // A new status needs a new id: the server may have the old entry already, and would take the same id for a repeat.
                val same = before[child.studentId]?.takeIf { it.status == status && it.problem == null }
                same ?: WaitingEntry(UUID.randomUUID().toString(), user, child.studentId, date, section, status, at.toString(), child.rollNo, child.name)
            },
        )
        scheduler.schedule()
    }

    /** Changes an entry that the server has. Needs internet and a reason. */
    suspend fun correct(entryId: String, status: AttendanceStatus, reason: String): ApiFailure? {
        val user = session.userId ?: return null
        return when (val r = apiCall { api.correctAttendance(entryId, CorrectionRequest(status, reason)) }) {
            is ApiResult.Failure -> r.error
            is ApiResult.Success -> {
                dao.removeWaiting(user, listOf(r.value.studentId), r.value.date)
                null
            }
        }
    }

    /** Entries that were marked again with another status and wait for staff to choose. */
    suspend fun markedTwice(): ApiResult<AttendanceConflictPage> = apiCall { api.listAttendanceConflicts(resolved = false, pageSize = 100) }

    suspend fun dismiss(entry: WaitingEntry) { dao.removeWaiting(entry.clientUuid) }

    /** Sends what waits, in parts, until nothing is left or there is no answer. Safe to call at any time and from anywhere. */
    suspend fun upload(): UploadOutcome = uploading.withLock {
        while (true) {
            val user = session.userId ?: return@withLock UploadOutcome.SIGNED_OUT
            val batch = dao.toSend(user, BATCH).ifEmpty { return@withLock UploadOutcome.DONE }
            when (val r = send(batch)) {
                is ApiResult.Success -> settle(user, batch, r.value)
                is ApiResult.Failure -> {
                    val refused = r.error as? ApiFailure.Refused
                    if (refused?.status == 401) return@withLock UploadOutcome.SIGNED_OUT
                    if (refused == null || refused.status != 422) return@withLock UploadOutcome.OFFLINE
                    // One unreadable entry must not hold up the others: find it by sending them one at a time.
                    for (entry in batch) {
                        when (val one = send(listOf(entry))) {
                            is ApiResult.Success -> settle(user, listOf(entry), one.value)
                            is ApiResult.Failure ->
                                if ((one.error as? ApiFailure.Refused)?.status == 422) dao.setProblem(entry.clientUuid, "invalid") else return@withLock UploadOutcome.OFFLINE
                        }
                    }
                }
            }
        }
        @Suppress("UNREACHABLE_CODE") UploadOutcome.DONE
    }

    private suspend fun send(batch: List<WaitingEntry>) = apiCall {
        api.syncAttendance(SyncRequest(device.value, batch.map { SyncItem(it.clientUuid, it.studentId, it.sectionId, it.date, it.status, AttendanceSource.MANUAL, it.recordedAt) }))
    }

    private suspend fun settle(user: String, batch: List<WaitingEntry>, answer: SyncResult) {
        val sent = batch.associateBy { it.clientUuid }
        val stored = answer.accepted.map { it.clientUuid to it.id } + answer.duplicate.map { it.clientUuid to it.id }
        val known = stored.mapNotNull { (uuid, id) -> sent[uuid]?.let { KnownEntry(user, it.studentId, it.date, it.sectionId, id, it.status, it.recordedAt) } } +
            answer.conflict.mapNotNull { c -> c.existing?.let { e -> sent[c.clientUuid]?.let { KnownEntry(user, it.studentId, it.date, it.sectionId, e.id, e.status, e.markedAt) } } }
        // With an existing entry the server lists the difference for staff to settle; without one it refused the entry.
        val problems = answer.conflict.filter { it.existing == null }.associate { it.clientUuid to it.reason }
        val answered = stored.map { it.first } + answer.conflict.map { it.clientUuid }
        // An entry without any answer would be sent for ever.
        val unanswered = (sent.keys - answered.toSet()).associateWith { "unanswered" }
        dao.settle(known, known.map { SavedDay(user, it.sectionId, it.date) }.toSet(), answered - problems.keys, problems + unanswered)
    }

    /** Something may be waiting from last time. */
    suspend fun resume() {
        val user = session.userId ?: return
        if (dao.countToSend(user) > 0) scheduler.schedule()
    }

    suspend fun forgetLists(user: String) = dao.forgetLists(user)

    private companion object {
        const val BATCH = 200
    }
}
