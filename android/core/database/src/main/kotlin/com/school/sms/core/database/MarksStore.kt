package com.school.sms.core.database

import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Fresh
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.MarkEntry
import com.school.sms.core.network.api.MarkEntryBase
import com.school.sms.core.network.api.MarksBulkUpdate
import com.school.sms.core.network.api.MarksSaveResultRejected
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.apiCall
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** One box of a marks sheet, with the names that are shown while its mark waits. */
data class MarkBox(val section: String, val term: Int, val classSubject: String, val enrollment: String, val student: String, val name: String, val rollNo: Int?, val subject: String, val room: String)

/**
 * Marks that were entered on this phone. Entering always works; [upload] sends them with what the box held before, and the server
 * takes a mark only if the box still holds that. Otherwise both marks are shown and a person chooses.
 */
@Singleton
class MarksStore @Inject constructor(private val dao: ChangeDao, @Fresh private val exams: ExamsApi, private val session: SessionStore, private val scheduler: UploadScheduler) {
    private val uploading = Mutex()
    private val writing = Mutex()

    /** Also those that have arrived, until the phone has read the school's list again. */
    val changes: Flow<List<MarkChange>> = session.forUser(dao::watchMarks)

    /** [value] and [shown], what the box held for the person, as [MarkText]. */
    suspend fun save(box: MarkBox, value: String, shown: String, at: Instant = Instant.now()) {
        val user = session.userId ?: return
        writing.withLock {
            val before = dao.mark(user, box.enrollment, box.classSubject, box.term)
            val base = when (before?.state) {
                null -> shown
                ChangeState.WAITING -> before.base
                ChangeState.SENT -> before.value
                // The person has seen the school's mark next to their own.
                else -> before.theirs ?: before.base
            }
            val tried = before?.tried.orEmpty()
            // Back to what the school has, and nothing was sent on the way: there is nothing to tell.
            if (value == base && tried.isEmpty()) before?.let { dao.removeMark(it.changeId) }
            else dao.putMark(MarkChange(user, box.enrollment, box.classSubject, box.term, box.section, box.student, box.name, box.rollNo, box.subject, box.room, value, base, UUID.randomUUID().toString(), "$at", tried = tried))
        }
        scheduler.soon()
    }

    /** "Keep the school's mark", or the person has read why a mark was not taken. */
    suspend fun drop(change: MarkChange) = dao.removeMark(change.changeId)

    /** "Use mine", after both marks were shown; or once more after the server said no. */
    suspend fun insist(change: MarkChange) {
        writing.withLock {
            if (dao.mark(change.userId, change.enrollmentId, change.classSubjectId, change.termNo)?.changeId != change.changeId) return
            dao.putMark(change.copy(changeId = UUID.randomUUID().toString(), base = change.theirs ?: change.base, state = ChangeState.WAITING, problem = null, theirs = null, theirName = null))
        }
        scheduler.soon()
    }

    suspend fun resume() {
        val user = session.userId ?: return
        if (dao.marks(user, ChangeState.WAITING).isNotEmpty()) scheduler.schedule()
    }

    /** [readBack]: also reads the lists again in which marks of this phone have arrived. */
    suspend fun upload(readBack: Boolean = true): UploadOutcome = uploading.withLock {
        while (true) {
            val user = session.userId ?: return UploadOutcome.SIGNED_OUT
            val rows = writing.withLock {
                val waiting = dao.marks(user, ChangeState.WAITING)
                val first = waiting.firstOrNull() ?: return@withLock emptyList()
                // One subject at a time: the server refuses a whole request when one of its subjects is not the teacher's.
                waiting.filter { it.sectionId == first.sectionId && it.termNo == first.termNo && it.classSubjectId == first.classSubjectId }
                    // Written down before sending: if the answer gets lost, the phone still knows its own mark when it meets it.
                    .onEach { dao.markTried(it.changeId, (it.triedValues + quoted(it.value)).distinct().joinToString(BETWEEN)) }
            }
            if (rows.isEmpty()) break
            val outcome = send(rows)
            if (outcome != UploadOutcome.DONE) return outcome
        }
        if (readBack) readBack() else UploadOutcome.DONE
    }

    private suspend fun send(rows: List<MarkChange>): UploadOutcome {
        val first = rows.first()
        val answer = apiCall { exams.putMarks(MarksBulkUpdate(first.sectionId, first.termNo, rows.map { MarkEntry(it.enrollmentId, it.classSubjectId, number(it.value), it.value == MarkText.ABSENT, MarkEntryBase(number(it.base), it.base == MarkText.ABSENT)) })) }
        when (answer) {
            is ApiResult.Success -> {
                val refused = answer.value.rejected.associateBy { it.enrollmentId }
                writing.withLock { rows.forEach { row -> refused[row.enrollmentId]?.let { refuse(row, it) } ?: arrived(row) } }
            }
            is ApiResult.Failure -> {
                val e = answer.error
                if (e.isSignedOut) return UploadOutcome.SIGNED_OUT
                if (e.isPassing) return UploadOutcome.OFFLINE
                val status = (e as ApiFailure.Refused).status
                // One unreadable mark must not hold up the others.
                if (status == 422 && rows.size > 1) {
                    for (row in rows) send(listOf(row)).let { if (it != UploadOutcome.DONE) return it }
                    return UploadOutcome.DONE
                }
                val why = when (status) { 409 -> "locked"; 403 -> "not_yours"; 404 -> "gone"; else -> "invalid" }
                rows.forEach { dao.markProblem(it.changeId, ChangeState.REFUSED, why, null, null) }
            }
        }
        return UploadOutcome.DONE
    }

    private suspend fun arrived(row: MarkChange) {
        // Changed again while this was on its way: the new mark replaces the one that has just arrived.
        if (dao.markSent(row.changeId) == 0) dao.markBase(row.userId, row.enrollmentId, row.classSubjectId, row.termNo, row.value)
    }

    private suspend fun refuse(row: MarkChange, no: MarksSaveResultRejected) {
        val current = no.current?.let { MarkText.of(it.obtained, it.isAbsent) }
        when {
            no.code != "stale" || current == null -> dao.markProblem(row.changeId, ChangeState.REFUSED, no.code, null, null)
            // The school has a mark that this phone sent earlier and never heard back about. That is no difference between two people.
            quoted(current) in row.triedValues -> dao.markBase(row.userId, row.enrollmentId, row.classSubjectId, row.termNo, current)
            else -> dao.markProblem(row.changeId, ChangeState.DIFFERS, "stale", current, no.current?.updatedByName)
        }
    }

    /** What arrived is kept on top of the older list until the list itself has been read again. */
    private suspend fun readBack(): UploadOutcome {
        val user = session.userId ?: return UploadOutcome.SIGNED_OUT
        for ((list, rows) in dao.marks(user, ChangeState.SENT).groupBy { it.sectionId to it.termNo }) {
            val r = apiCall { exams.getMarks(list.first, list.second) }
            if (r is ApiResult.Failure && r.error.isSignedOut) return UploadOutcome.SIGNED_OUT
            if (r is ApiResult.Failure && r.error.isPassing) return UploadOutcome.DONE // everything is uploaded; this can wait
            rows.forEach { dao.removeMark(it.changeId) }
        }
        return UploadOutcome.DONE
    }

    /** The list on the screen may already say the same as marks that have arrived. */
    suspend fun seen(sheet: MarksSheet) {
        val user = session.userId ?: return
        val now = sheet.entries.associate { (it.enrollmentId to it.classSubjectId) to MarkText.of(it.obtained, it.isAbsent) }
        dao.marks(user, ChangeState.SENT).filter { it.sectionId == sheet.sectionId && it.termNo == sheet.termNo && (now[it.enrollmentId to it.classSubjectId] ?: MarkText.NONE) == it.value }.forEach { dao.removeMark(it.changeId) }
    }

    private companion object {
        const val BETWEEN = " "
        val MarkChange.triedValues get() = tried.split(BETWEEN).filter(String::isNotEmpty)
        fun quoted(value: String) = value.ifEmpty { "-" }
        /** An absent child has 0 for the server. */
        fun number(value: String) = when (value) { MarkText.NONE -> null; MarkText.ABSENT -> "0"; else -> value }
    }
}
