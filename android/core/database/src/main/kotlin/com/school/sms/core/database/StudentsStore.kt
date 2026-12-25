package com.school.sms.core.database

import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiJson
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.Fresh
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.Enrollment
import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.api.MarksSheetStudent
import com.school.sms.core.network.api.QRApi
import com.school.sms.core.network.api.QrRegenerateRequest
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionStudents
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentBase
import com.school.sms.core.network.api.StudentCreate
import com.school.sms.core.network.api.StudentPatch
import com.school.sms.core.network.api.StudentReserveRequest
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.all
import com.school.sms.core.network.apiCall
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.time.Instant
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** A student with what was changed on this phone. [card] is what their QR code says, null when only the server knows; [spareCard] takes its place when it is lost. */
data class StudentRecord(val student: Student, val card: String? = null, val spareCard: String? = null, val waiting: Boolean = false)

/** What became of a change that was just made. */
sealed interface Saved {
    data object AtSchool : Saved
    /** It is on this phone and goes when there is internet. */
    data object OnPhone : Saved
    data class Refused(val step: StudentStep) : Saved
}

val StudentStep.needsPerson get() = state == ChangeState.DIFFERS || state == ChangeState.REFUSED

/** The fields that somebody else changed too: their value and the one entered here, as the server writes them. */
val StudentStep.differences: List<Triple<String, String?, String?>> get() {
    val mine = json(body)
    val before = json(base)
    val now = json(theirs)
    return now.keys.filter { it in before && now[it] != before[it] }.map { f -> Triple(f, now[f].text(), mine[if (f == FAMILY) CNIC else f].text()) }.filter { it.second != it.third }
}

private const val CNIC = "father_cnic"
private const val FAMILY = "family_id"
private const val FEE = "monthly_fee"
private const val DISCOUNT = "fee_discount"
private const val SECTION = "section_id"
private const val ROLL = "roll_no"

private fun json(text: String?): JsonObject = text?.let { ApiJson.parseToJsonElement(it).jsonObject } ?: JsonObject(emptyMap())
private fun kotlinx.serialization.json.JsonElement?.text(): String? = if (this == null || this is JsonNull) null else (this as? kotlinx.serialization.json.JsonPrimitive)?.content
private inline fun <reified T> T.asJson() = ApiJson.encodeToString(kotlinx.serialization.serializer<T>(), this)
private inline fun <reified T> read(text: String): T = ApiJson.decodeFromString(kotlinx.serialization.serializer<T>(), text)

/** All that can be changed of a student, as this person sees it. */
private fun Student.base() = StudentBase(
    admissionNo, name, gender, dateOfBirth, Clearable(enrollment.sectionId), Clearable(enrollment.rollNo), fatherName, familyId?.let { Clearable(it) }, Clearable(guardianName), Clearable(whatsappNumber),
    whatsappOptIn, Clearable(preferredLanguage), address, Clearable(monthlyFee), feeDiscount ?: 0,
)

/** Of [all], what belongs to the fields of [patch]. A fee and its discount are one thing, and so are a class and the roll number in it. */
private fun baseFor(patch: JsonObject, all: JsonObject): JsonObject {
    val fields = patch.keys.flatMap { when (it) { CNIC -> listOf(FAMILY); FEE, DISCOUNT -> listOf(FEE, DISCOUNT); SECTION, ROLL -> listOf(SECTION, ROLL); else -> listOf(it) } }.toSet()
    return JsonObject(all.filterKeys { it in fields })
}

private fun maskPhone(number: String?) = number?.filter { it.isDigit() }.orEmpty().let { d -> if (d.isEmpty()) "" else if (d.length < 5) "****" else "*".repeat(d.length - 4) + d.takeLast(4) }
private fun maskCnic(cnic: String) = "*****-*******-${cnic.last { it.isDigit() }}"

/** The student that the server will make of this. */
private fun StudentCreate.student(id: String, step: StudentStep) = Student(
    id, admissionNo.orEmpty(), name, gender, dateOfBirth, Enrollment(id, "", "", step.className.orEmpty(), sectionId, step.sectionName.orEmpty(), rollNo), fatherName, guardianName, address, whatsappNumber, maskPhone(whatsappNumber),
    whatsappOptIn == true, false, preferredLanguage, 1, maskCnic(fatherCnic), null, step.at, step.at, step.at.takeIf { whatsappOptIn == true }, monthlyFee, feeDiscount ?: 0,
)

private fun Student.with(p: StudentPatch, step: StudentStep) = copy(
    admissionNo = p.admissionNo ?: admissionNo, name = p.name ?: name, gender = p.gender ?: gender, dateOfBirth = p.dateOfBirth ?: dateOfBirth,
    enrollment = enrollment.copy(
        sectionId = p.sectionId ?: enrollment.sectionId, className = step.className ?: enrollment.className, sectionName = step.sectionName ?: enrollment.sectionName,
        rollNo = p.rollNo.let { if (it != null) it.value else enrollment.rollNo.takeIf { p.sectionId == null } },
    ),
    fatherName = p.fatherName ?: fatherName, fatherCnicMasked = p.fatherCnic?.let(::maskCnic) ?: fatherCnicMasked, guardianName = p.guardianName.let { if (it != null) it.value else guardianName },
    whatsappNumber = p.whatsappNumber ?: whatsappNumber, whatsappNumberMasked = p.whatsappNumber?.let(::maskPhone) ?: whatsappNumberMasked, optedOutByStop = optedOutByStop && p.whatsappNumber == null,
    whatsappOptIn = p.whatsappOptIn ?: whatsappOptIn, optedInAt = if (p.whatsappOptIn == true) step.at else if (p.whatsappOptIn == false) null else optedInAt,
    preferredLanguage = p.preferredLanguage.let { if (it != null) it.value else preferredLanguage }, address = p.address ?: address,
    monthlyFee = p.monthlyFee.let { if (it != null) it.value else monthlyFee }, feeDiscount = p.feeDiscount ?: feeDiscount,
)

/** The marks sheet with students in it who were added on this phone; the server takes the id of a new student for their place in the class too. */
fun MarksSheet.with(new: List<Student>): MarksSheet {
    val more = new.filter { n -> students.none { it.studentId == n.id } }.ifEmpty { return this }
    return copy(students = (students + more.map { MarksSheetStudent(it.id, it.id, it.name, it.enrollment.rollNo) }).sortedBy { it.rollNo ?: Int.MAX_VALUE })
}

fun Student.summary() = StudentSummary(id, admissionNo, name, fatherName, enrollment.className, enrollment.sectionName, enrollment.sectionId, enrollment.rollNo, whatsappOptIn, whatsappNumberMasked)

/** [this] with [steps] of the same student in it, null when there is nobody, or nobody any more. What the school did not take is left out, except a new student. */
private fun StudentRecord?.with(steps: List<StudentStep>): StudentRecord? = steps.fold(this) { r, s ->
    val waiting = s.state == ChangeState.WAITING
    when (s.kind) {
        StudentStep.ADD -> StudentRecord(s.answer?.let { read<Student>(it) } ?: read<StudentCreate>(s.body!!).student(s.studentId, s), s.card, null, s.state != ChangeState.SENT)
        StudentStep.EDIT -> if (r == null || s.needsPerson) r else r.copy(student = s.answer?.let { read<Student>(it) } ?: r.student.with(read<StudentPatch>(s.body!!), s), waiting = r.waiting || waiting)
        StudentStep.CARD -> if (r == null || s.needsPerson) r else r.copy(student = r.student.copy(qrVersion = s.cardVersion!!), card = s.card, spareCard = null, waiting = r.waiting || waiting)
        else -> if (s.needsPerson) r else null
    }
}

private val IN_CLASS = compareBy<StudentRecord>({ it.student.enrollment.rollNo ?: Int.MAX_VALUE }, { it.student.name })

/** Students that were added on this phone and that the lists of the school do not have yet; of every class without a [section]. */
fun interface Newcomers {
    suspend fun of(section: String?): List<Student>
}

/**
 * Students as this phone knows them, and what an admin does with them. Everything is written down here first and sent in the same order.
 * A new student has their id, admission number and card from the start: the server hands those out in advance, see [stock].
 */
@Singleton
class StudentsStore @Inject constructor(
    private val dao: StudentDao, private val answers: AnswerDao, private val api: StudentsApi, @Fresh private val fresh: StudentsApi, @Fresh private val qr: QRApi, private val sessions: SessionsApi,
    private val session: SessionStore, private val scheduler: UploadScheduler,
) : Newcomers {
    private val uploading = Mutex()
    private val writing = Mutex()

    val steps: Flow<List<StudentStep>> = session.forUser(dao::watch)

    // ---------------------------------------------------------------- reading

    /** The class in roll order. Asks the server, and takes what is on the phone when there is no answer. */
    suspend fun inSection(section: String): List<StudentRecord> = merged(section, records(api.getSectionStudents(section)))

    private fun records(list: SectionStudents) = list.data.map { StudentRecord(it.student, it.token, it.nextToken) }

    private suspend fun merged(section: String, kept: List<StudentRecord>): List<StudentRecord> {
        val steps = session.userId?.let { dao.steps(it) }.orEmpty().groupBy { it.studentId }
        if (steps.isEmpty()) return kept.sortedWith(IN_CLASS)
        val here = kept.associateBy { it.student.id }
        val arriving = steps.filter { (id, own) -> id !in here && own.any { it.kind == StudentStep.ADD || it.className != null } }.mapNotNull { (id, own) -> (if (own.first().kind == StudentStep.ADD) null else onPhone(id)).with(own) }
        return (kept.mapNotNull { r -> steps[r.student.id]?.let { r.with(it) } ?: r.takeIf { r.student.id !in steps } } + arriving).filter { it.student.enrollment.sectionId == section }.sortedWith(IN_CLASS)
    }

    override suspend fun of(section: String?): List<Student> = session.userId?.let { dao.steps(it) }.orEmpty().groupBy { it.studentId }.values.filter { it.first().kind == StudentStep.ADD }
        .mapNotNull { null.with(it)?.student }.filter { section == null || it.enrollment.sectionId == section }

    /** One student. Null when there is no answer and the phone does not know them. */
    suspend fun find(id: String): ApiResult<StudentRecord> {
        val steps = session.userId?.let { dao.steps(it, id) }.orEmpty()
        if (steps.firstOrNull()?.kind == StudentStep.ADD) return null.with(steps)?.let { ApiResult.Success(it) } ?: ApiResult.Failure(GONE)
        val answer = withTimeoutOrNull(PATIENCE_MS) { apiCall { api.getStudent(id) } } ?: ApiResult.Failure(ApiFailure.Offline)
        val kept = onPhone(id)
        val now = when (answer) {
            // The cards kept here belong to the version of the card that the student had then.
            is ApiResult.Success -> kept?.takeIf { it.student.qrVersion == answer.value.qrVersion }?.copy(student = answer.value) ?: StudentRecord(answer.value)
            is ApiResult.Failure -> if (answer.error == ApiFailure.Offline || answer.error.isPassing) kept ?: return answer else return answer
        }
        return now.with(steps)?.let { ApiResult.Success(it) } ?: ApiResult.Failure(GONE)
    }

    private suspend fun onPhone(id: String): StudentRecord? {
        val user = session.userId ?: return null
        return answers.classesWith(user, "\"$id\"").firstNotNullOfOrNull { q -> kept(user, q).find { it.student.id == id } }
    }

    private suspend fun kept(user: String, question: String) = answers.body(user, question)?.let { records(read<SectionStudents>(it)) }.orEmpty()

    /** Every student of the classes that are on this phone, for a search without internet. */
    suspend fun everyone(): List<StudentRecord> {
        val user = session.userId ?: return emptyList()
        val steps = dao.steps(user).groupBy { it.studentId }
        val kept = answers.classesWith(user, "").flatMap { kept(user, it) }.distinctBy { it.student.id }
        val known = kept.map { it.student.id }.toSet()
        return kept.mapNotNull { r -> steps[r.student.id].let { if (it == null) r else r.with(it) } } + steps.filterKeys { it !in known }.values.mapNotNull { null.with(it) }
    }

    /** Children with the same father. Without internet only those whose class is on this phone. */
    suspend fun siblings(of: Student): List<StudentSummary> {
        val answer = withTimeoutOrNull(PATIENCE_MS) { apiCall { api.getStudentFamily(of.id) } }
        if (answer is ApiResult.Success) return answer.value.members.filter { it.id != of.id }
        val family = of.familyId ?: return emptyList()
        return everyone().map { it.student }.filter { it.familyId == family && it.id != of.id }.map { it.summary() }
    }

    // ---------------------------------------------------------------- what the server handed out in advance

    /** The admission number that the next student gets, null when only the server can tell. */
    suspend fun nextNumber(): String? = numbers().firstOrNull()

    private suspend fun numbers(): List<String> {
        val user = session.userId ?: return emptyList()
        val current = (apiCall { sessions.all() } as? ApiResult.Success)?.value?.find { it.isCurrent } ?: return emptyList()
        return dao.numbers(user, current.id).map { it.number }
    }

    /** Fills up the numbers and cards for new students. Only an admin adds students. */
    suspend fun stock() {
        val me = (session.state.value as? SessionState.SignedIn)?.me?.takeIf { it.role == Role.ADMIN } ?: return
        val numbers = numbers().size
        val cards = dao.countCards(me.id)
        if (numbers >= NUMBERS / 2 && cards >= CARDS / 2) return
        val more = (apiCall { fresh.reserveForStudents(StudentReserveRequest(if (numbers < NUMBERS / 2) NUMBERS - numbers else 0, if (cards < CARDS / 2) CARDS - cards else 0)) } as? ApiResult.Success)?.value ?: return
        if (session.userId != me.id) return
        dao.dropOtherSessions(me.id, more.sessionId)
        val now = System.currentTimeMillis()
        dao.putNumbers(more.numbers.mapIndexed { i, n -> ReservedNumber(me.id, n, more.sessionId, now * 1000 + i) })
        dao.putCards(more.cards.map { ReservedStudent(me.id, it.studentId, it.token) })
    }

    // ---------------------------------------------------------------- changing

    /** Adds [students], each with the class to put them in, and returns their ids. A number typed by hand is kept; the others get the next ones while there are any. */
    suspend fun add(students: List<Pair<StudentCreate, Section>>, at: Instant = Instant.now()): List<String> {
        val user = session.userId ?: return emptyList()
        if (students.isEmpty()) return emptyList()
        return writing.withLock {
            val typed = students.mapNotNull { it.first.admissionNo }.toSet()
            val numbers = numbers().filter { it !in typed }.iterator()
            val cards = dao.cards(user, students.size).iterator()
            val rows = students.map { (body, room) ->
                val card = if (cards.hasNext()) cards.next() else null
                val id = card?.studentId ?: "${UUID.randomUUID()}"
                val full = body.copy(id = id, admissionNo = body.admissionNo ?: if (numbers.hasNext()) numbers.next() else null)
                StudentStep(user, id, StudentStep.ADD, full.name, "${room.className}-${room.name}", full.asJson(), null, room.className, room.name, card = card?.token, cardVersion = 1, changeId = "${UUID.randomUUID()}", at = "$at")
            }
            dao.add(rows, rows.mapNotNull { read<StudentCreate>(it.body!!).admissionNo })
            rows.map { it.studentId }
        }.also { scheduler.schedule() }
    }

    /** Changes [shown], the student as the person saw them. [room] is the new class, when that changes. */
    suspend fun edit(shown: Student, patch: StudentPatch, room: Section?, at: Instant = Instant.now()) {
        val user = session.userId ?: return
        val new = json(patch.copy(base = null).asJson())
        if (new.isEmpty()) return
        val base = baseFor(new, json(shown.base().asJson()))
        writing.withLock {
            val last = dao.steps(user, shown.id).lastOrNull()
            // The server has not seen it, so it goes there as if it had been entered like this at once.
            val untouched = last != null && last.state == ChangeState.WAITING && !last.tried
            when {
                last?.kind == StudentStep.ADD && (untouched || last.needsPerson) -> dao.put(last.copy(
                    name = patch.name ?: last.name, room = room?.let { "${it.className}-${it.name}" } ?: last.room, className = room?.className ?: last.className, sectionName = room?.name ?: last.sectionName,
                    body = JsonObject((json(last.body) + new).filterValues { it !is JsonNull }).toString(), changeId = "${UUID.randomUUID()}", state = ChangeState.WAITING, problem = null, theirs = null,
                ))
                last?.kind == StudentStep.EDIT && untouched -> dao.put(last.copy(
                    name = patch.name ?: last.name, body = JsonObject(json(last.body) + new).toString(), base = JsonObject(base + json(last.base)).toString(),
                    className = room?.className ?: last.className, sectionName = room?.name ?: last.sectionName, changeId = "${UUID.randomUUID()}",
                ))
                else -> dao.put(StudentStep(
                    user, shown.id, StudentStep.EDIT, shown.name, shown.enrollment.run { "$className-$sectionName" }, new.toString(), base.toString(), room?.className, room?.name, shown.enrollment.sectionId,
                    changeId = "${UUID.randomUUID()}", at = "$at",
                ))
            }
        }
        scheduler.schedule()
    }

    /** A new card in the place of a lost one, with what the server signed in advance. False when this phone has none. */
    suspend fun replaceCard(record: StudentRecord, at: Instant = Instant.now()): Boolean {
        val user = session.userId ?: return false
        val s = record.student
        dao.put(StudentStep(user, s.id, StudentStep.CARD, s.name, s.enrollment.run { "$className-$sectionName" }, fromSection = s.enrollment.sectionId, card = record.spareCard ?: return false, cardVersion = s.qrVersion + 1, changeId = "${UUID.randomUUID()}", at = "$at"))
        scheduler.schedule()
        return true
    }

    suspend fun remove(s: Student, at: Instant = Instant.now()) {
        val user = session.userId ?: return
        writing.withLock {
            val own = dao.steps(user, s.id)
            val add = own.firstOrNull { it.kind == StudentStep.ADD }
            // The school never heard of them.
            if (add != null && (add.needsPerson || add.state == ChangeState.WAITING && !add.tried)) dao.removeAll(user, s.id)
            else dao.put(StudentStep(user, s.id, StudentStep.REMOVE, s.name, s.enrollment.run { "$className-$sectionName" }, fromSection = s.enrollment.sectionId, changeId = "${UUID.randomUUID()}", at = "$at"))
        }
        scheduler.schedule()
    }

    /** What the school has stays. A new student who was not taken goes altogether. */
    suspend fun drop(step: StudentStep) { if (step.kind == StudentStep.ADD) dao.removeAll(step.userId, step.studentId) else dao.remove(step.changeId) }

    /** "Use mine", after both were shown; or once more after the server said no. */
    suspend fun insist(step: StudentStep) {
        writing.withLock {
            val now = dao.steps(step.userId, step.studentId).find { it.changeId == step.changeId } ?: return
            val theirs = json(now.theirs)
            val base = if (now.state == ChangeState.DIFFERS) JsonObject(json(now.base).mapValues { (f, v) -> theirs[f] ?: v }).toString() else now.base
            dao.put(now.copy(changeId = "${UUID.randomUUID()}", base = base, state = ChangeState.WAITING, problem = null, theirs = null))
        }
        scheduler.soon()
    }

    // ---------------------------------------------------------------- sending

    /** Sends what was just done with one student while the person waits, but not for long. */
    suspend fun sendNow(student: String): Saved {
        withTimeoutOrNull(PATIENCE_MS) { upload(readBack = false) }
        val left = session.userId?.let { dao.steps(it, student) }.orEmpty()
        return left.lastOrNull { it.needsPerson }?.let { Saved.Refused(it) } ?: if (left.any { it.state == ChangeState.WAITING }) Saved.OnPhone else Saved.AtSchool
    }

    suspend fun forgetSent() = dao.forgetSent()

    suspend fun resume() {
        val user = session.userId ?: return
        if (dao.steps(user).any { it.state == ChangeState.WAITING }) scheduler.schedule()
    }

    suspend fun upload(readBack: Boolean = true): UploadOutcome = uploading.withLock {
        while (true) {
            val user = session.userId ?: return UploadOutcome.SIGNED_OUT
            val step = writing.withLock {
                // A new student who was not taken holds up what was done with them later, and nobody else.
                val notThere = dao.notThere(user)
                dao.steps(user).groupBy { it.studentId }.values.filter { own -> notThere.none { id -> own.any { it.state != ChangeState.SENT && it.body?.contains(id) == true } } }.mapNotNull { own -> own.takeUnless { l -> l.any { it.kind == StudentStep.ADD && it.needsPerson } }?.find { it.state == ChangeState.WAITING } }.minByOrNull { it.seq }?.also { dao.tried(it.changeId) }
            } ?: break
            val failure = send(step) ?: continue
            return if (failure.isSignedOut) UploadOutcome.SIGNED_OUT else UploadOutcome.OFFLINE
        }
        if (readBack) readBack() else UploadOutcome.DONE
    }

    /** Null when there was an answer, whatever it was. */
    private suspend fun send(s: StudentStep): ApiFailure? {
        val r = apiCall {
            when (s.kind) {
                StudentStep.ADD -> fresh.createStudent(read<StudentCreate>(s.body!!)).asJson()
                StudentStep.EDIT -> fresh.updateStudent(s.studentId, read<StudentPatch>(s.body!!).copy(base = read<StudentBase>(s.base!!))).asJson()
                StudentStep.CARD -> null.also { qr.regenerateStudentQr(s.studentId, QrRegenerateRequest(s.cardVersion)) }
                else -> null.also { fresh.deleteStudent(s.studentId) }
            }
        }
        if (r is ApiResult.Success) return null.also { dao.sent(s.changeId, r.value) }
        val e = (r as ApiResult.Failure).error
        if (e.isSignedOut || e.isPassing) return e
        val refused = e as ApiFailure.Refused
        if (s.kind == StudentStep.REMOVE && refused.status == 404) return null.also { dao.sent(s.changeId, null) }
        if (refused.fields.any { it.code == "changed" }) {
            val now = apiCall { fresh.getStudent(s.studentId) }
            if (now is ApiResult.Failure && (now.error.isPassing || now.error.isSignedOut)) return now.error
            if (now is ApiResult.Success) return null.also { dao.problem(s.changeId, ChangeState.DIFFERS, "stale", baseFor(json(s.body), json(now.value.base().asJson())).toString()) }
        }
        dao.problem(s.changeId, ChangeState.REFUSED, when {
            refused.status == 404 -> "gone"
            refused.status == 403 -> "not_yours"
            refused.fields.isNotEmpty() -> refused.fields.first().run { if (code == "student_exists" || code == "number_taken" || code == "roll_no_taken") code else "wrong_$field" }
            s.kind == StudentStep.CARD -> "card_replaced"
            refused.code == ErrorCode.CONFLICT -> if (s.kind == StudentStep.ADD && json(s.body)["whatsapp_opt_in"].text() != "true") "gone" else "said_stop"
            else -> "invalid"
        }, null)
        return null
    }

    /** What arrived is kept on top of the older lists until the lists themselves have been read again. */
    private suspend fun readBack(): UploadOutcome {
        val user = session.userId ?: return UploadOutcome.SIGNED_OUT
        val sent = dao.steps(user).filter { it.state == ChangeState.SENT }
        if (sent.isEmpty()) return UploadOutcome.DONE
        val sections = sent.flatMap { listOf(it.fromSection, json(it.body)[SECTION].text()) }.filterNotNull().distinct()
        for (section in sections) {
            val r = apiCall { fresh.getSectionStudents(section) }
            if (r is ApiResult.Failure && r.error.isSignedOut) return UploadOutcome.SIGNED_OUT
            if (r is ApiResult.Failure && r.error.isPassing) return UploadOutcome.DONE // everything is uploaded; this can wait
            answers.drop(user, Keeper.KEPT + section) // marks sheets and class results have other names in them now
        }
        sent.forEach { dao.remove(it.changeId) }
        stock()
        return UploadOutcome.DONE
    }

    private companion object {
        const val NUMBERS = 20
        const val CARDS = 200
        const val PATIENCE_MS = 6_000L
        val GONE = ApiFailure.Refused(404, ErrorCode.NOT_FOUND, "Student not found")
    }
}
