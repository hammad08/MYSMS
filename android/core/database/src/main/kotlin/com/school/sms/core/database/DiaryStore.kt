package com.school.sms.core.database

import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiJson
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.Fresh
import com.school.sms.core.network.PAGE
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.all
import com.school.sms.core.network.api.DiaryApi
import com.school.sms.core.network.api.DiaryCreate
import com.school.sms.core.network.api.DiaryEntry
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.DiaryLineWrite
import com.school.sms.core.network.api.DiaryPatch
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.apiCall
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.YearMonth
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** The subjects this person may write in the diary of a class; null means all of them. */
fun Me.subjectsIn(sectionId: String): Set<String>? {
    if (role == Role.ADMIN) return null
    val own = assignments.filter { it.sectionId == sectionId }
    return if (own.any { it.subjectId == null }) null else own.mapNotNull { it.subjectId }.toSet()
}

/** A whole month at once: the phone then has every day of it, and the server is asked once. */
suspend fun DiaryApi.month(section: String, month: YearMonth): List<DiaryEntry> =
    all({ listDiary(it, PAGE, sectionId = section, from = "${month.atDay(1)}", to = "${month.atEndOfMonth()}") }, { it.data }, { it.pagination })

/** Homework of one subject as it is kept on the phone. */
@Serializable
data class Homework(val homework: String, val notes: String? = null, val deadline: String? = null) {
    internal fun text() = ApiJson.encodeToString(serializer(), this)
}

fun DiaryLine.homework() = Homework(homework, notes, deadline)
private fun read(text: String?) = text?.let { ApiJson.decodeFromString(Homework.serializer(), it) }
val DiaryChange.mine get() = read(line)
val DiaryChange.theirHomework get() = read(theirs)

/** The diary with what was changed on this phone in it. Null when there is nothing for that day. */
fun DiaryEntry?.with(changes: List<DiaryChange>, section: String, date: String): DiaryEntry? {
    val mine = changes.filter { it.sectionId == section && it.date == date && !it.needsPerson }
    if (mine.isEmpty()) return this
    val changed = mine.associateBy { it.subjectId }
    val lines = this?.lines.orEmpty().filter { it.subjectId !in changed } + mine.mapNotNull { c -> c.mine?.let { DiaryLine(c.subjectId, c.subject, it.homework, it.notes, it.deadline) } }
    if (lines.isEmpty()) return null
    // In the order that the diary had; a new subject comes last.
    val order = this?.lines.orEmpty().mapIndexed { i, l -> l.subjectId to i }.toMap()
    val sorted = lines.sortedBy { order[it.subjectId] ?: Int.MAX_VALUE }
    return this?.copy(lines = sorted) ?: DiaryEntry("", section, mine.first().room, date, sorted, 0, null, "", mine.first().at)
}

/**
 * Homework that was written on this phone. Several teachers write in one diary: other subjects are always kept, and only when somebody
 * else changed the same subject both texts are shown and a person chooses.
 */
@Singleton
class DiaryStore @Inject constructor(private val dao: ChangeDao, @Fresh private val diary: DiaryApi, private val session: SessionStore, private val scheduler: UploadScheduler) {
    private val uploading = Mutex()
    private val writing = Mutex()

    val changes: Flow<List<DiaryChange>> = session.forUser(dao::watchDiary)

    /** [line] null takes the homework out. [shown] is what the diary had for this subject when the person began. */
    suspend fun save(section: String, room: String, date: String, subject: String, subjectName: String, line: Homework?, shown: Homework?, at: Instant = Instant.now()) {
        val user = session.userId ?: return
        writing.withLock {
            val before = dao.homework(user, section, date, subject)
            val base = when (before?.state) {
                null -> shown?.text()
                ChangeState.WAITING -> before.base
                ChangeState.SENT -> before.line
                ChangeState.DIFFERS -> before.theirs
                else -> before.base
            }
            val text = line?.text()
            if (text == base && before?.tried == null) before?.let { dao.removeDiary(it.changeId) }
            else dao.putDiary(DiaryChange(user, section, date, subject, subjectName, room, text, base, UUID.randomUUID().toString(), "$at", tried = before?.tried))
        }
        scheduler.soon()
    }

    suspend fun drop(change: DiaryChange) = dao.removeDiary(change.changeId)

    suspend fun insist(change: DiaryChange) {
        writing.withLock {
            if (dao.homework(change.userId, change.sectionId, change.date, change.subjectId)?.changeId != change.changeId) return
            val base = if (change.state == ChangeState.DIFFERS) change.theirs else change.base
            dao.putDiary(change.copy(changeId = UUID.randomUUID().toString(), base = base, state = ChangeState.WAITING, problem = null, theirs = null))
        }
        scheduler.soon()
    }

    suspend fun resume() {
        val user = session.userId ?: return
        if (dao.diary(user, ChangeState.WAITING).isNotEmpty()) scheduler.schedule()
    }

    suspend fun upload(): UploadOutcome = uploading.withLock {
        while (true) {
            val me = (session.state.value as? SessionState.SignedIn)?.me ?: return UploadOutcome.SIGNED_OUT
            val row = writing.withLock { dao.diary(me.id, ChangeState.WAITING).firstOrNull() } ?: break
            val failure = send(me, row) ?: continue
            if (failure.isSignedOut) return UploadOutcome.SIGNED_OUT
            return UploadOutcome.OFFLINE
        }
        readBack()
    }

    /** Null when there was an answer, whatever it was. */
    private suspend fun send(me: Me, row: DiaryChange): ApiFailure? {
        repeat(TRIES) {
            val now = when (val r = apiCall { diary.listDiary(sectionId = row.sectionId, date = row.date).data.firstOrNull() }) {
                is ApiResult.Success -> r.value
                is ApiResult.Failure -> return failed(row, r.error)
            }
            val theirs = now?.lines?.find { it.subjectId == row.subjectId }?.homework()?.text()
            if (theirs == row.line) return null.also { arrived(row) } // an earlier try arrived, although its answer did not
            if (theirs != row.base && theirs.orEmpty() !in row.tried?.split("\n").orEmpty()) {
                dao.diaryProblem(row.changeId, ChangeState.DIFFERS, "stale", theirs)
                return null
            }
            if (row.line == null && now?.lastSentVersion != null && now.lines.size == 1) return null.also { dao.diaryProblem(row.changeId, ChangeState.REFUSED, "only_line_sent", null) }
            // Written down before sending: if the answer gets lost, the phone still knows its own text when it meets it.
            val same = writing.withLock { dao.diaryTried(row.changeId, (row.tried?.split("\n").orEmpty() + row.line.orEmpty()).distinct().joinToString("\n")) }
            if (same == 0) return null // changed again meanwhile: the new text goes instead
            when (val r = apiCall { write(me, now, row) }) {
                is ApiResult.Success -> return null.also { arrived(row) }
                // Somebody else saved this diary just now: read it again and go on from there.
                is ApiResult.Failure -> r.error.let { if (it !is ApiFailure.Refused || it.status != 409 && it.status != 404) return failed(row, it) }
            }
        }
        return ApiFailure.Offline // many write at once; later is as good
    }

    private suspend fun failed(row: DiaryChange, e: ApiFailure): ApiFailure? {
        if (e.isSignedOut || e.isPassing) return e
        val refused = e as ApiFailure.Refused
        val why = when {
            refused.status == 403 -> "not_yours"
            refused.status == 404 -> "gone"
            else -> refused.fields.firstOrNull()?.code ?: "invalid"
        }
        dao.diaryProblem(row.changeId, ChangeState.REFUSED, why, null)
        return null
    }

    private suspend fun arrived(row: DiaryChange) = writing.withLock {
        if (dao.diarySent(row.changeId) == 0) dao.diaryBase(row.userId, row.sectionId, row.date, row.subjectId, row.line)
    }

    private suspend fun write(me: Me, now: DiaryEntry?, row: DiaryChange) {
        val line = row.mine?.let { h -> DiaryLineWrite(row.subjectId, h.homework, h.notes?.let { Clearable(it) }, h.deadline?.let { Clearable(it) }) }
        when {
            now == null -> if (line != null) diary.createDiary(DiaryCreate(row.sectionId, row.date, listOf(line)))
            line == null && now.lines.all { it.subjectId == row.subjectId } -> diary.deleteDiary(now.id)
            else -> {
                // The server keeps the subjects of other teachers; the rest of what this person may write has to be repeated.
                val own = me.subjectsIn(row.sectionId)
                val rest = now.lines.filter { it.subjectId != row.subjectId && (own == null || it.subjectId in own) }
                    .map { l -> DiaryLineWrite(l.subjectId, l.homework, l.notes?.let { Clearable(it) }, l.deadline?.let { Clearable(it) }) }
                diary.updateDiary(now.id, DiaryPatch(rest + listOfNotNull(line), now.version))
            }
        }
    }

    private suspend fun readBack(): UploadOutcome {
        val user = session.userId ?: return UploadOutcome.SIGNED_OUT
        for ((list, rows) in dao.diary(user, ChangeState.SENT).groupBy { it.sectionId to it.date.take(7) }) {
            val r = apiCall { diary.month(list.first, YearMonth.parse(list.second)) }
            if (r is ApiResult.Failure && r.error.isSignedOut) return UploadOutcome.SIGNED_OUT
            if (r is ApiResult.Failure && r.error.isPassing) return UploadOutcome.DONE
            rows.forEach { dao.removeDiary(it.changeId) }
        }
        return UploadOutcome.DONE
    }

    private companion object { const val TRIES = 3 }
}
