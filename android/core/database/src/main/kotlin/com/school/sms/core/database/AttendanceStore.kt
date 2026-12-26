package com.school.sms.core.database

import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Fresh
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.AttendanceApi
import com.school.sms.core.network.api.AttendanceConflictPage
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.CorrectionRequest
import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.ScanRequest
import com.school.sms.core.network.api.ScanResultResult
import com.school.sms.core.network.api.SectionDayStatus
import com.school.sms.core.network.api.StatusCounts
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.SyncItem
import com.school.sms.core.network.api.SyncRequest
import com.school.sms.core.network.api.SyncResult
import com.school.sms.core.network.apiCall
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

data class Child(val studentId: String, val rollNo: Int?, val name: String, val known: KnownEntry?, val waiting: WaitingEntry?, val without: WithoutEntry? = null, val correction: Correction? = null)

/** One class on one day, as far as this phone knows. [saved]: the server counts the day as taken. [saving]: staff saved it here and the server does not know yet. */
data class ClassDay(val children: List<Child>, val saved: Boolean, val saving: String? = null)

/** What became of one scanned card. */
sealed interface ScanAnswer {
    /** [onPhone]: kept here until there is internet; present or late is this phone's reckoning until the server decides. [name] is null when the phone does not know the child. */
    data class Marked(val name: String?, val rollNo: Int?, val status: AttendanceStatus, val at: String, val onPhone: Boolean, val section: SectionRow? = null) : ScanAnswer
    data class Already(val name: String?, val status: AttendanceStatus, val at: String) : ScanAnswer
    /** [reason]: one of the server's words, or "not_a_card". */
    data class Refused(val reason: String, val name: String? = null, val className: String? = null, val sectionName: String? = null) : ScanAnswer
}

/**
 * The server's rule, so that staff see the right counts without internet too: present up to and including the cut-off, late after it.
 * [cutoff] is empty only for someone who signed in before the server sent it.
 */
internal fun scanStatus(at: Instant, cutoff: String?): AttendanceStatus {
    val late = cutoff != null && at.atZone(ZoneId.of("Asia/Karachi")).toLocalTime() > LocalTime.parse(cutoff)
    return if (late) AttendanceStatus.LATE else AttendanceStatus.PRESENT
}

/**
 * Attendance on this phone. Saving always works, without internet too; the entries wait here until [upload] has an answer for
 * them. The server's rules decide: the first entry of a child and day stays, and an upload may be repeated.
 */
@Singleton
class AttendanceStore @Inject constructor(
    private val dao: AttendanceDao,
    @Fresh private val api: AttendanceApi,
    private val session: SessionStore,
    private val scheduler: UploadScheduler,
    private val device: DeviceId,
    private val newcomers: Newcomers,
) {
    private val uploading = Mutex()
    /** Class lists fetched since the app started: person, class and day. */
    private val ahead = mutableSetOf<Triple<String, String, String>>()

    val waiting: Flow<List<WaitingEntry>> = session.forUser(dao::watchAll)

    /** Entries that the school has and that were changed here. */
    val corrections: Flow<List<Correction>> = session.forUser(dao::watchCorrections)

    /** The classes the person may mark, from the last time there was internet. */
    suspend fun sections(): List<SectionRow> {
        val user = session.userId ?: return emptyList()
        val known = dao.sections(user)
        // A class that was made here a moment ago, with its first children.
        val new = newcomers.of(null).map { it.enrollment }.filter { e -> known.none { it.sectionId == e.sectionId } }.distinctBy { it.sectionId }
        return known + new.mapIndexed { i, e -> SectionRow(user, e.sectionId, known.size + i, e.className, e.sectionName) }
    }

    suspend fun loadDayStatus(date: String? = null): ApiResult<AttendanceDayStatus> {
        val user = session.userId
        return apiCall { api.getAttendanceStatus(date) }.also { r ->
            // Only today's answer is the list to keep: another day may lie in an older session with other classes.
            if (r is ApiResult.Success && date == null && user != null) {
                dao.replaceSections(user, r.value.sections.mapIndexed { i, s -> SectionRow(user, s.sectionId, i, s.className, s.sectionName) })
            }
        }
    }

    /**
     * How today stands as far as this phone knows, for when the server cannot be reached. Null when it has no class list. Whether today is
     * a day off is the server's to say: it is told by [dayOff].
     */
    suspend fun dayStatus(date: String, dayOff: Boolean = false): AttendanceDayStatus? {
        val rooms = sections().ifEmpty { return null }
        return AttendanceDayStatus(date, dayOff, rooms.map { room ->
            val day = day(room.sectionId, date)
            val taken = day != null && (day.saved || day.saving != null || day.children.any { it.waiting?.source == AttendanceSource.MANUAL && it.waiting.problem == null })
            val marks = day?.children.orEmpty().mapNotNull { c -> c.waiting?.takeIf { it.problem == null }?.status ?: c.known?.status }
            fun count(s: AttendanceStatus) = marks.count { it == s }
            SectionDayStatus(room.sectionId, room.className, room.sectionName, taken, if (!taken) null else StatusCounts(count(AttendanceStatus.PRESENT), count(AttendanceStatus.ABSENT), count(AttendanceStatus.LATE), count(AttendanceStatus.LEAVE)))
        })
    }

    /** What the phone knows, without asking the server. Null when it has never seen the class list. */
    suspend fun day(section: String, date: String): ClassDay? {
        val user = session.userId ?: return null
        val roster = withNew(user, section, dao.roster(user, section)).ifEmpty { return null }
        val known = dao.known(user, section, date).associateBy { it.studentId }
        val waiting = dao.waiting(user, section, date).associateBy { it.studentId }
        val without = dao.withoutEntry(user, section, date).associateBy { it.studentId }
        val corrected = dao.corrections(user, section, date).associateBy { it.studentId }
        val children = roster.map { r ->
            // A change that waits is shown as if the school had it already.
            val correction = corrected[r.studentId]?.takeIf { it.entryId == known[r.studentId]?.entryId }
            val entry = known[r.studentId]?.let { k -> if (correction == null) k else k.copy(status = correction.status, changedAt = correction.at) }
            Child(r.studentId, r.rollNo, r.name, entry, waiting[r.studentId], without[r.studentId], correction)
        }
        return ClassDay(children, dao.isSaved(user, section, date), dao.dayToSave(user, section, date)?.at)
    }

    /** Students who were added on this phone just now stand in the list as well. */
    private suspend fun withNew(user: String, section: String, roster: List<RosterRow>): List<RosterRow> {
        val new = newcomers.of(section).filter { n -> roster.none { it.studentId == n.id } }.ifEmpty { return roster }
        return (roster + new.map { it.row(user) }).sortedWith(compareBy({ it.rollNo ?: Int.MAX_VALUE }, { it.name }))
    }

    private fun Student.row(user: String) = RosterRow(user, enrollment.sectionId, id, 0, enrollment.rollNo, name)

    /** Asks the server and keeps the answer. Returns why it failed, or null. */
    suspend fun refreshDay(section: String, date: String): ApiFailure? {
        val user = session.userId ?: return signedOut
        return refreshDay(user, section, date)
    }

    /** Keeps the lists of these classes on the phone, so that every card can be scanned without internet. A long list of classes is fetched once a day. */
    suspend fun fetchAhead(sections: List<String>, date: String) {
        val user = session.userId ?: return
        for (section in sections) {
            val key = Triple(user, section, date)
            if (sections.size > FEW && key in ahead) continue
            if (refreshDay(user, section, date) == ApiFailure.Offline) return
            ahead += key
        }
    }

    /** For [user] only: nothing is asked or kept once someone else, or nobody, is signed in. */
    private suspend fun refreshDay(user: String, section: String, date: String): ApiFailure? {
        if (session.userId != user) return signedOut
        val review = when (val r = apiCall { api.getAttendanceReview(section, date) }) {
            is ApiResult.Failure -> return r.error
            is ApiResult.Success -> r.value
        }
        val children = review.unscanned.map { Triple(it.student.id, it.student.rollNo, it.student.name) } +
            review.scanned.map { Triple(it.studentId, it.rollNo, it.studentName) }
        val roster = children.sortedWith(compareBy({ it.second ?: Int.MAX_VALUE }, { it.third }))
            .mapIndexed { i, (id, roll, name) -> RosterRow(user, section, id, i, roll, name) }
        val known = review.scanned.map { KnownEntry(user, it.studentId, date, section, it.id, it.status, it.markedAt, it.correctedAt) }
        if (session.userId != user) return signedOut
        dao.replaceDay(user, section, date, roster, known, review.saved, review.unscanned.map { WithoutEntry(user, it.student.id, date, section, it.proposedStatus?.let { p -> AttendanceStatus.entries.first { s -> s.value == p.value } }) })
        // Signed out while this was being written: the names must not stay.
        if (session.userId != user) {
            dao.forgetLists(user)
            return signedOut
        }
        return null
    }

    private val signedOut = ApiFailure.Refused(401, ErrorCode.UNAUTHENTICATED, "Signed out")

    /**
     * "Save attendance": keeps [entries] on the phone and has them uploaded. An entry saved before with the same status keeps its id,
     * and a scanned card stays a scan. [entries] may be empty, when every child was scanned.
     */
    suspend fun save(section: String, date: String, entries: Map<Child, AttendanceStatus>, at: Instant) {
        val user = session.userId ?: return
        val before = dao.waiting(user, section, date).filter { it.problem == null }.associateBy { it.studentId }
        val rows = entries.map { (child, status) ->
            // A new status needs a new id: the server may have the old entry already, and would take the same id for a repeat.
            val same = before[child.studentId]?.takeIf { it.status == status }
            same ?: WaitingEntry(UUID.randomUUID().toString(), user, child.studentId, date, section, status, at.toString(), child.rollNo, child.name)
        }
        // An entry made by hand tells the server that the day is saved; scans do not. The server may refuse that entry, so the day is
        // kept as well until the server counts it.
        dao.save(rows, if (dao.isSaved(user, section, date)) null else DayToSave(user, section, date, at.toString()))
        scheduler.schedule()
    }

    /**
     * One scanned card. The server is asked first, but not for long: a line of children is waiting. Without an answer the scan is
     * kept here under the same id, so that it does not matter whether the server had it already. Without a [section] the card says
     * which class it is; the gate phone knows no classes and leaves that to the server.
     */
    suspend fun scan(text: String, section: String?, date: String, at: Instant): ScanAnswer {
        val me = (session.state.value as? SessionState.SignedIn)?.me ?: return ScanAnswer.Refused("signed_out")
        val card = Card.read(text) ?: return ScanAnswer.Refused("not_a_card")
        if (card.schoolId != me.schoolId) return ScanAnswer.Refused("wrong_school")
        val gate = me.role == Role.GATE
        val new = if (gate) null else newcomers.of(null).find { it.id == card.studentId }?.row(me.id)
        val child = new ?: dao.child(me.id, card.studentId)
        val sections = if (gate) emptyList() else dao.sections(me.id)
        val home = child?.let { c -> sections.find { it.sectionId == c.sectionId } }
        val waiting = dao.waitingFor(me.id, card.studentId, date)?.takeIf { it.problem == null }
        val known = dao.knownFor(me.id, card.studentId, date)
        // Someone marked absent or on leave who shows a card now is here after all; the server is told.
        if (waiting != null && waiting.status.isHere) return ScanAnswer.Already(child?.name, waiting.status, waiting.recordedAt)
        if (known != null && known.status.isHere) return ScanAnswer.Already(child?.name, known.status, known.markedAt)

        val id = UUID.randomUUID().toString()
        // The school cannot know a child who was added here a moment ago.
        val asked = if (new != null) null else withTimeoutOrNull(PATIENCE_MS) { apiCall { api.scanAttendance(ScanRequest(text, section, date, id, at.toString())) } }
        val refused = (asked as? ApiResult.Failure)?.error as? ApiFailure.Refused
        when {
            asked is ApiResult.Success -> {
                val r = asked.value
                val entry = r.entry
                if (r.result == ScanResultResult.INVALID || entry == null) {
                    return ScanAnswer.Refused(r.reason ?: "unknown_student", r.student?.name, r.student?.className, r.student?.sectionName)
                }
                // The server's word on the class comes first: the child may have moved since the lists were fetched.
                val place = r.student?.let { c -> sections.find { it.className == c.className && it.sectionName == c.sectionName } } ?: home
                val room = section ?: place?.sectionId
                if (room != null && !gate) dao.settle(listOf(KnownEntry(me.id, entry.studentId, date, room, entry.id, entry.status, entry.markedAt, entry.correctedAt)), emptySet(), emptyList(), emptyMap())
                if (waiting != null) replaceByServer(me.id, waiting)
                return if (r.result == ScanResultResult.MARKED) ScanAnswer.Marked(entry.studentName, entry.rollNo, entry.status, entry.markedAt, onPhone = false, place)
                else ScanAnswer.Already(entry.studentName, entry.status, entry.markedAt)
            }
            refused?.status == 401 -> return ScanAnswer.Refused("signed_out")
            refused?.status == 422 -> return ScanAnswer.Refused(refused.fields.firstOrNull()?.code ?: "invalid", child?.name)
        }

        // Staff scan one class, whose list is on the phone. A child of another class would only be refused later, when nobody looks.
        if (section != null && child != null && child.sectionId != section) return ScanAnswer.Refused("other_section", child.name, home?.className, home?.sectionName)
        // A child nobody here knows may be new: the scan is kept, and the server says who it is and which class.
        val status = scanStatus(at, me.lateCutoff)
        val row = WaitingEntry(id, me.id, card.studentId, date, child?.sectionId.takeUnless { gate }.orEmpty(), status, at.toString(), child?.rollNo, child?.name.orEmpty(), source = AttendanceSource.QR, token = text)
        dao.save(listOf(row), waiting?.let(::stillToSave))
        scheduler.schedule()
        return ScanAnswer.Marked(child?.name, child?.rollNo, status, at.toString(), onPhone = true, home)
    }

    private val AttendanceStatus.isHere get() = this == AttendanceStatus.PRESENT || this == AttendanceStatus.LATE

    /** [gone] was made by hand and may have been the only entry to say that the day is saved. */
    private fun stillToSave(gone: WaitingEntry) = if (gone.source == AttendanceSource.MANUAL) DayToSave(gone.userId, gone.sectionId, gone.date, gone.recordedAt) else null

    private suspend fun replaceByServer(user: String, waiting: WaitingEntry) {
        stillToSave(waiting)?.let { if (!dao.isSaved(user, it.sectionId, it.date)) dao.putDayToSave(it) }
        dao.removeWaiting(waiting.clientUuid)
        scheduler.schedule()
    }

    /** Changes an entry that the school has. It waits here until there is internet; the school refuses it when somebody else changed the entry meanwhile. */
    suspend fun change(child: Child, status: AttendanceStatus, reason: String, at: Instant = Instant.now()) {
        val user = session.userId ?: return
        val entry = child.known ?: return
        val before = dao.correction(user, entry.entryId)?.takeIf { it.problem == null }
        val base = before?.base ?: entry.status
        if (status == base && before?.tried.isNullOrEmpty()) dao.removeCorrection(user, entry.entryId)
        else dao.putCorrection(Correction(user, entry.entryId, child.studentId, entry.sectionId, entry.date, child.rollNo, child.name, status, base, reason, "$at", before?.tried.orEmpty()))
        dao.removeWaiting(user, listOf(child.studentId), entry.date)
        scheduler.schedule()
    }

    suspend fun dismiss(correction: Correction) = dao.removeCorrection(correction.userId, correction.entryId)

    private suspend fun sendCorrections(user: String): UploadOutcome {
        while (true) {
            val row = dao.correctionsToSend(user).firstOrNull() ?: return UploadOutcome.DONE
            dao.correctionTried(user, row.entryId, (row.triedStatuses + row.status.value).distinct().joinToString(" "))
            when (val r = apiCall { api.correctAttendance(row.entryId, CorrectionRequest(row.status, row.reason, row.base)) }) {
                is ApiResult.Success -> {
                    dao.putKnown(listOf(KnownEntry(user, row.studentId, row.date, row.sectionId, row.entryId, r.value.status, r.value.markedAt, r.value.correctedAt)))
                    // Changed again while this was on its way: the new change goes next.
                    if (dao.removeCorrection(user, row.entryId, row.at) == 0) dao.correctionBase(user, row.entryId, row.status)
                }
                is ApiResult.Failure -> {
                    if (r.error.isSignedOut) return UploadOutcome.SIGNED_OUT
                    if (r.error.isPassing) return UploadOutcome.OFFLINE
                    val status = (r.error as ApiFailure.Refused).status
                    if (status == 409) {
                        val failure = refreshDay(user, row.sectionId, row.date)
                        if (failure != null && (failure.isPassing || failure.isSignedOut)) return if (failure.isSignedOut) UploadOutcome.SIGNED_OUT else UploadOutcome.OFFLINE
                        val now = dao.knownFor(user, row.studentId, row.date)?.status
                        // An earlier try of this phone arrived without its answer: that is no difference between two people.
                        if (now != null && now != row.base && now.value in row.triedStatuses) {
                            dao.correctionBase(user, row.entryId, now)
                            continue
                        }
                    }
                    dao.correctionProblem(user, row.entryId, row.at, when (status) { 409 -> "changed_meanwhile"; 403 -> "not_allowed"; 404 -> "entry_gone"; else -> "invalid" })
                }
            }
        }
    }

    private val Correction.triedStatuses get() = tried.split(" ").filter(String::isNotEmpty)

    /** Settles an entry that was marked twice. The list of those comes from the server, so this needs internet too. */
    suspend fun correct(entryId: String, status: AttendanceStatus, reason: String): ApiFailure? {
        val user = session.userId ?: return signedOut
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
        val user = session.userId ?: return@withLock UploadOutcome.SIGNED_OUT
        val entries = sendEntries()
        if (entries == UploadOutcome.DONE) sendCorrections(user) else entries
    }

    private suspend fun sendEntries(): UploadOutcome {
        while (true) {
            val user = session.userId ?: return UploadOutcome.SIGNED_OUT
            val batch = dao.toSend(user, BATCH).ifEmpty { return saveDays(user) }
            when (val r = send(batch)) {
                is ApiResult.Success -> settle(user, batch, r.value)
                is ApiResult.Failure -> {
                    val refused = r.error as? ApiFailure.Refused
                    if (refused?.status == 401) return UploadOutcome.SIGNED_OUT
                    if (refused == null || refused.status != 422) return UploadOutcome.OFFLINE
                    // One unreadable entry must not hold up the others: find it by sending them one at a time.
                    for (entry in batch) {
                        when (val one = send(listOf(entry))) {
                            is ApiResult.Success -> settle(user, listOf(entry), one.value)
                            is ApiResult.Failure ->
                                if ((one.error as? ApiFailure.Refused)?.status == 422) dao.setProblem(entry.clientUuid, "invalid") else return UploadOutcome.OFFLINE
                        }
                    }
                }
            }
        }
    }

    private suspend fun send(batch: List<WaitingEntry>) = apiCall {
        api.syncAttendance(SyncRequest(device.value, batch.map { SyncItem(it.clientUuid, it.studentId, it.sectionId.ifEmpty { null }, it.date, it.status, it.source, it.recordedAt, it.token) }))
    }

    /**
     * Tells the server about saved days that it does not count yet: all children were scanned, or it refused what was marked by hand. One child's entry is sent again exactly as the server has it:
     * that changes nothing, and because it comes from "Save attendance" the server counts the day.
     */
    private suspend fun saveDays(user: String): UploadOutcome {
        for (day in dao.daysToSave(user)) {
            when (val failure = refreshDay(user, day.sectionId, day.date)) {
                null -> {
                    val entry = dao.known(user, day.sectionId, day.date).firstOrNull()
                    if (entry != null && !dao.isSaved(user, day.sectionId, day.date)) {
                        val repeat = WaitingEntry(UUID.randomUUID().toString(), user, entry.studentId, day.date, day.sectionId, entry.status, day.at, null, "")
                        when (val r = send(listOf(repeat))) {
                            is ApiResult.Success -> settle(user, listOf(repeat), r.value)
                            is ApiResult.Failure -> return UploadOutcome.OFFLINE
                        }
                    }
                }
                is ApiFailure.Refused -> when (failure.status) {
                    401 -> return UploadOutcome.SIGNED_OUT
                    403, 404, 422 -> Unit // the class is gone or no longer theirs
                    else -> return UploadOutcome.OFFLINE // too many requests or a fault of the server: the day waits
                }
                else -> return UploadOutcome.OFFLINE
            }
            dao.clearDayToSave(user, day.sectionId, day.date)
        }
        return UploadOutcome.DONE
    }

    private suspend fun settle(user: String, batch: List<WaitingEntry>, answer: SyncResult) {
        val sent = batch.associateBy { it.clientUuid }
        val stored = answer.accepted.map { it.clientUuid to it.id } + answer.duplicate.map { it.clientUuid to it.id }
        val known = stored.mapNotNull { (uuid, id) -> sent[uuid]?.let { KnownEntry(user, it.studentId, it.date, it.sectionId, id, it.status, it.recordedAt) } } +
            answer.conflict.mapNotNull { c -> c.existing?.let { e -> sent[c.clientUuid]?.let { KnownEntry(user, it.studentId, it.date, it.sectionId, e.id, e.status, e.markedAt, e.correctedAt) } } }
        // With an existing entry the server lists the difference for staff to settle; without one it refused the entry.
        val problems = answer.conflict.filter { it.existing == null }.associate { it.clientUuid to it.reason }
        val answered = stored.map { it.first } + answer.conflict.map { it.clientUuid }
        // An entry without any answer would be sent for ever.
        val unanswered = (sent.keys - answered.toSet()).associateWith { "unanswered" }
        val byHand = known.filter { k -> batch.any { it.studentId == k.studentId && it.date == k.date && it.source == AttendanceSource.MANUAL } }
        dao.settle(known.filter { it.sectionId.isNotEmpty() }, byHand.map { SavedDay(user, it.sectionId, it.date) }.toSet(), answered - problems.keys, problems + unanswered)
        // The school may have changed its cut-off since this phone last heard of it: the server says who was late.
        batch.filter { it.source == AttendanceSource.QR && it.sectionId.isNotEmpty() }.map { it.sectionId to it.date }.distinct().forEach { (section, date) -> refreshDay(user, section, date) }
    }

    /** Something may be waiting from last time. */
    suspend fun resume() {
        val user = session.userId ?: return
        if (dao.countToSend(user) > 0 || dao.correctionsToSend(user).isNotEmpty() || dao.daysToSave(user).isNotEmpty()) scheduler.schedule()
    }

    suspend fun forgetLists(user: String) {
        ahead.removeAll { it.first == user }
        dao.forgetLists(user)
    }

    private companion object {
        const val BATCH = 200
        const val FEW = 8
        const val PATIENCE_MS = 4_000L
    }
}
