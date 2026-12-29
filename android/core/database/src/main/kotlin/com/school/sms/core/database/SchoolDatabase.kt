package com.school.sms.core.database

import androidx.room.AutoMigration
import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.Transaction
import androidx.room.TypeConverter
import androidx.room.TypeConverters
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import kotlinx.coroutines.flow.Flow

/** Every row belongs to the person who was signed in ([userId]); nobody else on the same phone sees or uploads it. */
@Entity(tableName = "sections", primaryKeys = ["userId", "sectionId"])
data class SectionRow(val userId: String, val sectionId: String, val position: Int, val className: String, val sectionName: String)

@Entity(tableName = "roster", primaryKeys = ["userId", "sectionId", "studentId"])
data class RosterRow(val userId: String, val sectionId: String, val studentId: String, val position: Int, val rollNo: Int?, val name: String)

/** An entry that the server is known to have. [changedAt]: when it was last corrected. */
@Entity(tableName = "known_entries", primaryKeys = ["userId", "studentId", "date"], indices = [Index("userId", "sectionId", "date")])
data class KnownEntry(val userId: String, val studentId: String, val date: String, val sectionId: String, val entryId: String, val status: AttendanceStatus, val markedAt: String, val changedAt: String? = null)

/** A day that the server is known to count as taken. */
@Entity(tableName = "saved_days", primaryKeys = ["userId", "sectionId", "date"])
data class SavedDay(val userId: String, val sectionId: String, val date: String)

/** A child without an entry on that day. [proposed] is what the server suggests; null means that the child joined later, so nothing is missing. */
@Entity(tableName = "without_entry", primaryKeys = ["userId", "studentId", "date"], indices = [Index("userId", "sectionId", "date")])
data class WithoutEntry(val userId: String, val studentId: String, val date: String, val sectionId: String, val proposed: AttendanceStatus?)

/** Staff tapped "Save attendance" at [at], and no entry that waits will tell the server so: all children were scanned. */
@Entity(tableName = "days_to_save", primaryKeys = ["userId", "sectionId", "date"])
data class DayToSave(val userId: String, val sectionId: String, val date: String, val at: String)

/**
 * Saved on this phone, not on the server yet. [problem] is the reason why the server refused it; it is then not sent again.
 * One row per child and day: saving again replaces it. A scanned card has its text in [token]; the server checks it and works
 * out present or late from the time. On a gate phone the class and the name are not known and stay empty.
 */
@Entity(tableName = "waiting", indices = [Index("userId", "studentId", "date", unique = true)])
data class WaitingEntry(
    @PrimaryKey val clientUuid: String,
    val userId: String,
    val studentId: String,
    val date: String,
    val sectionId: String,
    val status: AttendanceStatus,
    val recordedAt: String,
    val rollNo: Int?,
    val studentName: String,
    val problem: String? = null,
    @ColumnInfo(defaultValue = "manual") val source: AttendanceSource = AttendanceSource.MANUAL,
    val token: String? = null,
)

/**
 * A correction of an entry that the school has, made here and not on the server yet. [base] is the status that the person changed.
 * [tried]: statuses that were sent without getting an answer; one of them may have arrived.
 */
@Entity(tableName = "corrections", primaryKeys = ["userId", "entryId"], indices = [Index("userId", "sectionId", "date")])
data class Correction(
    val userId: String, val entryId: String, val studentId: String, val sectionId: String, val date: String, val rollNo: Int?, val studentName: String,
    val status: AttendanceStatus, val base: AttendanceStatus, val reason: String, val at: String, val tried: String = "", val problem: String? = null,
)

/** One answer of the server that screens need without internet. */
@Entity(tableName = "answers", primaryKeys = ["userId", "question"])
data class AnswerRow(val userId: String, val question: String, val body: String, val tag: String?, val at: Long)

/** What became of something that was entered on this phone. */
object ChangeState {
    const val WAITING = "waiting"
    /** The school has it, but what the phone last read of the school's list is older. */
    const val SENT = "sent"
    /** Somebody else changed the same thing meanwhile: a person has to choose. */
    const val DIFFERS = "differs"
    /** The server said no, see the problem of the row. It is not sent again unless the person wants it. */
    const val REFUSED = "refused"
}

/** Marks are written as text here: empty for no mark, [MarkText.ABSENT], or the number as people write it. */
object MarkText {
    const val NONE = ""
    const val ABSENT = "a"
    fun of(obtained: String?, absent: Boolean) = if (absent) ABSENT else obtained?.let { it.toBigDecimal().stripTrailingZeros().toPlainString() } ?: NONE
}

/**
 * A mark that was entered on this phone. [base] is what the box held when the person changed it, [theirs] what somebody else put
 * there meanwhile. [tried]: values that were sent without getting an answer, parted by spaces; one of them may have arrived.
 */
@Entity(tableName = "mark_changes", primaryKeys = ["userId", "enrollmentId", "classSubjectId", "termNo"], indices = [Index("changeId", unique = true)])
data class MarkChange(
    val userId: String, val enrollmentId: String, val classSubjectId: String, val termNo: Int, val sectionId: String, val studentId: String,
    val studentName: String, val rollNo: Int?, val subject: String, val room: String,
    val value: String, val base: String, val changeId: String, val at: String,
    val state: String = ChangeState.WAITING, val tried: String = "", val problem: String? = null, val theirs: String? = null, val theirName: String? = null,
)

/** Homework that was written or taken out ([line] null) on this phone. The lines are JSON, as the server takes them. */
@Entity(tableName = "diary_changes", primaryKeys = ["userId", "sectionId", "date", "subjectId"], indices = [Index("changeId", unique = true)])
data class DiaryChange(
    val userId: String, val sectionId: String, val date: String, val subjectId: String, val subject: String, val room: String,
    val line: String?, val base: String?, val changeId: String, val at: String, val state: String = ChangeState.WAITING,
    /** Texts that were sent without getting an answer, one JSON text in each row; an empty row is the homework taken out. Null when nothing was sent yet. */
    val tried: String? = null, val problem: String? = null, val theirs: String? = null,
)

/**
 * One thing that was done with a student on this phone, in the order of [seq]. [body] and [base] are JSON as the server takes them:
 * a StudentCreate or StudentPatch, and what the person saw before (StudentBase). [className] and [sectionName] belong to the class
 * that the body puts the student in, [fromSection] is the one they were in. [answer]: the student as the server had it after this step.
 */
@Entity(tableName = "student_steps", indices = [Index("userId", "studentId"), Index("changeId", unique = true)])
data class StudentStep(
    val userId: String, val studentId: String, val kind: String, val name: String, val room: String,
    val body: String? = null, val base: String? = null, val className: String? = null, val sectionName: String? = null, val fromSection: String? = null,
    /** The card to print: of a new student, or in the place of a lost one. [cardVersion] is its version. */
    val card: String? = null, val cardVersion: Int? = null,
    val changeId: String, val at: String, val state: String = ChangeState.WAITING, val tried: Boolean = false, val problem: String? = null, val theirs: String? = null, val answer: String? = null,
    @PrimaryKey(autoGenerate = true) val seq: Long = 0,
) {
    companion object {
        const val ADD = "add"
        const val EDIT = "edit"
        const val CARD = "card"
        const val REMOVE = "remove"
    }
}

/**
 * One thing that an admin did with the setup of the school on this phone, in the order of [seq]: what is sent to [path]. A new thing
 * has its [itemId] from here; for settings that is the path. [extra]: fields that the server adds by itself. [sentAt]: answers of the
 * server that are younger have it already.
 */
@Entity(tableName = "setup_steps", indices = [Index("userId", "itemId"), Index("changeId", unique = true)])
data class SetupStep(
    val userId: String, val changeId: String, val method: String, val path: String, val itemId: String, val name: String,
    val body: String?, val base: String?, val extra: String?, val at: String,
    val state: String = ChangeState.WAITING, val problem: String? = null, val theirs: String? = null, val sentAt: Long? = null,
    @PrimaryKey(autoGenerate = true) val seq: Long = 0,
) {
    val kind get() = path.substringBefore('/')

    companion object {
        const val POST = "POST"
        const val PATCH = "PATCH"
        const val PUT = "PUT"
        const val DELETE = "DELETE"
    }
}

/** Something that goes to parents, or results to lock, once there is internet: see [SendsStore]. One of a [kind] for each [itemId]. */
@Entity(tableName = "send_steps", indices = [Index("userId", "kind", "itemId", unique = true), Index("changeId", unique = true)])
data class SendStep(
    val userId: String, val changeId: String, val kind: String, val itemId: String, val name: String, val body: String, val at: String,
    val state: String = ChangeState.WAITING, val problem: String? = null,
    @PrimaryKey(autoGenerate = true) val seq: Long = 0,
) {
    companion object {
        const val LOCK = "lock"
        const val REPORTS = "reports"
        const val NOTICE = "notice"
        const val NOTICE_SEND = "notice_send"
        const val DIARY = "diary"
    }
}

/** An admission number that the server gives to nobody else. */
@Entity(tableName = "reserved_numbers", primaryKeys = ["userId", "number"])
data class ReservedNumber(val userId: String, val number: String, val sessionId: String, val position: Long)

/** The id for a student who is still to be added, with the card that the server signed for it. */
@Entity(tableName = "reserved_cards", primaryKeys = ["userId", "studentId"])
data class ReservedStudent(val userId: String, val studentId: String, val token: String)

internal class Converters {
    @TypeConverter fun status(value: String?) = value?.let { v -> AttendanceStatus.entries.first { it.value == v } }
    @TypeConverter fun text(status: AttendanceStatus?) = status?.value
    @TypeConverter fun source(value: String) = AttendanceSource.entries.first { it.value == value }
    @TypeConverter fun text(source: AttendanceSource) = source.value
}

/** New classes, subjects and so on that the server has not got yet. */
private const val NOT_THERE = "SELECT itemId FROM setup_steps WHERE userId = :user AND method = 'POST' AND state != 'sent'"

/** What is about a student the server has not got yet waits for the student. */
private const val ARRIVED = "studentId NOT IN (SELECT studentId FROM student_steps WHERE userId = :user AND kind = 'add' AND state != 'sent') AND sectionId NOT IN ($NOT_THERE)"

@Dao
abstract class AttendanceDao {
    @Query("SELECT * FROM sections WHERE userId = :user ORDER BY position") abstract suspend fun sections(user: String): List<SectionRow>
    @Query("SELECT * FROM roster WHERE userId = :user AND sectionId = :section ORDER BY position") abstract suspend fun roster(user: String, section: String): List<RosterRow>
    @Query("SELECT * FROM known_entries WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun known(user: String, section: String, date: String): List<KnownEntry>
    @Query("SELECT EXISTS(SELECT 1 FROM saved_days WHERE userId = :user AND sectionId = :section AND date = :date)") abstract suspend fun isSaved(user: String, section: String, date: String): Boolean
    @Query("SELECT * FROM waiting WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun waiting(user: String, section: String, date: String): List<WaitingEntry>
    @Query("SELECT * FROM without_entry WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun withoutEntry(user: String, section: String, date: String): List<WithoutEntry>
    @Query("SELECT * FROM waiting WHERE userId = :user AND studentId = :student AND date = :date") abstract suspend fun waitingFor(user: String, student: String, date: String): WaitingEntry?
    @Query("SELECT * FROM known_entries WHERE userId = :user AND studentId = :student AND date = :date") abstract suspend fun knownFor(user: String, student: String, date: String): KnownEntry?
    @Query("SELECT * FROM roster WHERE userId = :user AND studentId = :student LIMIT 1") abstract suspend fun child(user: String, student: String): RosterRow?
    @Query("SELECT * FROM days_to_save WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun dayToSave(user: String, section: String, date: String): DayToSave?
    @Query("SELECT * FROM days_to_save WHERE userId = :user") abstract suspend fun daysToSave(user: String): List<DayToSave>

    @Query("SELECT * FROM waiting WHERE userId = :user ORDER BY date, sectionId, rollNo, studentName") abstract fun watchAll(user: String): Flow<List<WaitingEntry>>
    @Query("SELECT * FROM waiting WHERE userId = :user AND problem IS NULL AND $ARRIVED ORDER BY recordedAt LIMIT :limit") abstract suspend fun toSend(user: String, limit: Int): List<WaitingEntry>
    @Query("SELECT COUNT(*) FROM waiting WHERE userId = :user AND problem IS NULL") abstract suspend fun countToSend(user: String): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putSections(rows: List<SectionRow>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putRoster(rows: List<RosterRow>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putKnown(rows: List<KnownEntry>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putSavedDay(row: SavedDay)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putWaiting(rows: List<WaitingEntry>)

    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putWithoutEntry(rows: List<WithoutEntry>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putDayToSave(row: DayToSave)

    @Query("DELETE FROM days_to_save WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun clearDayToSave(user: String, section: String, date: String)
    @Query("DELETE FROM sections WHERE userId = :user") abstract suspend fun clearSections(user: String)
    @Query("DELETE FROM roster WHERE userId = :user AND sectionId = :section") abstract suspend fun clearRoster(user: String, section: String)
    @Query("DELETE FROM known_entries WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun clearKnown(user: String, section: String, date: String)
    @Query("DELETE FROM without_entry WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun clearWithoutEntry(user: String, section: String, date: String)
    @Query("DELETE FROM saved_days WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun clearSavedDay(user: String, section: String, date: String)
    @Query("DELETE FROM waiting WHERE clientUuid = :id") abstract suspend fun removeWaiting(id: String): Int
    @Query("DELETE FROM waiting WHERE userId = :user AND studentId IN (:students) AND date = :date") abstract suspend fun removeWaiting(user: String, students: List<String>, date: String)
    @Query("UPDATE waiting SET problem = :problem WHERE clientUuid = :id") abstract suspend fun setProblem(id: String, problem: String)

    @Query("SELECT * FROM corrections WHERE userId = :user AND sectionId = :section AND date = :date AND problem IS NULL") abstract suspend fun corrections(user: String, section: String, date: String): List<Correction>
    @Query("SELECT * FROM corrections WHERE userId = :user AND entryId = :entry") abstract suspend fun correction(user: String, entry: String): Correction?
    @Query("SELECT * FROM corrections WHERE userId = :user AND problem IS NULL ORDER BY at") abstract suspend fun correctionsToSend(user: String): List<Correction>
    @Query("SELECT * FROM corrections WHERE userId = :user ORDER BY date, rollNo, studentName") abstract fun watchCorrections(user: String): Flow<List<Correction>>
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putCorrection(row: Correction)
    @Query("DELETE FROM corrections WHERE userId = :user AND entryId = :entry") abstract suspend fun removeCorrection(user: String, entry: String)
    /** Only when it was not changed again while it was sent. */
    @Query("DELETE FROM corrections WHERE userId = :user AND entryId = :entry AND at = :at") abstract suspend fun removeCorrection(user: String, entry: String, at: String): Int
    @Query("UPDATE corrections SET tried = :tried WHERE userId = :user AND entryId = :entry") abstract suspend fun correctionTried(user: String, entry: String, tried: String)
    @Query("UPDATE corrections SET base = :base WHERE userId = :user AND entryId = :entry") abstract suspend fun correctionBase(user: String, entry: String, base: AttendanceStatus)
    @Query("UPDATE corrections SET problem = :problem WHERE userId = :user AND entryId = :entry AND at = :at") abstract suspend fun correctionProblem(user: String, entry: String, at: String, problem: String)

    @Query("SELECT * FROM waiting") internal abstract suspend fun everyWaiting(): List<WaitingEntry>
    @Query("SELECT * FROM days_to_save") internal abstract suspend fun everyDayToSave(): List<DayToSave>
    @Insert(onConflict = OnConflictStrategy.REPLACE) protected abstract suspend fun putDaysToSave(rows: List<DayToSave>)

    /** From the file of an older version of the app: everything or nothing. */
    @Transaction
    internal open suspend fun take(waiting: List<WaitingEntry>, days: List<DayToSave>) {
        putWaiting(waiting)
        putDaysToSave(days)
    }

    @Query("SELECT DISTINCT userId FROM roster UNION SELECT DISTINCT userId FROM sections") abstract suspend fun peopleWithLists(): List<String>

    @Query("DELETE FROM sections WHERE userId = :user") protected abstract suspend fun dropSections(user: String)
    @Query("DELETE FROM roster WHERE userId = :user") protected abstract suspend fun dropRosters(user: String)
    @Query("DELETE FROM known_entries WHERE userId = :user") protected abstract suspend fun dropKnown(user: String)
    @Query("DELETE FROM without_entry WHERE userId = :user") protected abstract suspend fun dropWithoutEntry(user: String)
    @Query("DELETE FROM saved_days WHERE userId = :user") protected abstract suspend fun dropDays(user: String)

    @Transaction
    open suspend fun replaceSections(user: String, rows: List<SectionRow>) {
        clearSections(user)
        putSections(rows)
    }

    /** What the server says about one class and day takes the place of what was known before. */
    @Transaction
    open suspend fun replaceDay(user: String, section: String, date: String, roster: List<RosterRow>, known: List<KnownEntry>, saved: Boolean, without: List<WithoutEntry> = emptyList()) {
        clearRoster(user, section)
        putRoster(roster)
        clearKnown(user, section, date)
        putKnown(known)
        clearWithoutEntry(user, section, date)
        putWithoutEntry(without)
        clearSavedDay(user, section, date)
        if (saved) {
            putSavedDay(SavedDay(user, section, date))
            clearDayToSave(user, section, date)
        }
    }

    /** Both or neither: a save that is only half written would look finished. */
    @Transaction
    open suspend fun save(rows: List<WaitingEntry>, day: DayToSave?) {
        putWaiting(rows)
        if (day != null) putDayToSave(day)
    }

    /** The answer to one upload, all or nothing. A row that was saved again during the upload has a new id and stays. */
    @Transaction
    open suspend fun settle(known: List<KnownEntry>, days: Set<SavedDay>, done: List<String>, problems: Map<String, String>) {
        putKnown(known)
        days.forEach {
            putSavedDay(it)
            clearDayToSave(it.userId, it.sectionId, it.date)
        }
        done.forEach { removeWaiting(it) }
        problems.forEach { (id, reason) -> setProblem(id, reason) }
    }

    /** Names of children do not stay on the phone after signing out. Entries that wait to be uploaded do. */
    @Transaction
    open suspend fun forgetLists(user: String) {
        dropSections(user)
        dropRosters(user)
        dropKnown(user)
        dropWithoutEntry(user)
        dropDays(user)
    }
}

@Dao
interface AnswerDao {
    @Query("SELECT * FROM answers WHERE userId = :user AND question = :question") fun read(user: String, question: String): AnswerRow?
    @Insert(onConflict = OnConflictStrategy.REPLACE) fun write(row: AnswerRow)
    @Query("DELETE FROM answers WHERE userId = :user AND question = :question") fun delete(user: String, question: String)
    @Query("SELECT body FROM answers WHERE userId = :user AND question = :question") suspend fun body(user: String, question: String): String?
    @Query("SELECT question FROM answers WHERE userId = :user AND question LIKE 'sections/%/students' AND body LIKE '%' || :text || '%'") suspend fun classesWith(user: String, text: String): List<String>
    @Query("DELETE FROM answers WHERE userId = :user AND question = :question") suspend fun drop(user: String, question: String)
    @Query("DELETE FROM answers WHERE userId = :user AND question LIKE 'results/student/%'") suspend fun dropChildResults(user: String)
    @Query("DELETE FROM answers WHERE userId = :user") suspend fun forget(user: String)
    @Query("DELETE FROM answers") suspend fun forgetAll()
    @Query("DELETE FROM answers WHERE at < :before") suspend fun forgetOlder(before: Long)
}

@Dao
abstract class ChangeDao {
    @Query("SELECT * FROM mark_changes WHERE userId = :user ORDER BY termNo, room, subject, rollNo, studentName") abstract fun watchMarks(user: String): Flow<List<MarkChange>>
    @Query("SELECT * FROM mark_changes WHERE userId = :user AND enrollmentId = :enrollment AND classSubjectId = :subject AND termNo = :term") abstract suspend fun mark(user: String, enrollment: String, subject: String, term: Int): MarkChange?
    @Query("SELECT * FROM mark_changes WHERE userId = :user AND state = :state ORDER BY at") abstract suspend fun marks(user: String, state: String): List<MarkChange>
    @Query("SELECT * FROM mark_changes WHERE userId = :user AND state = 'waiting' AND $ARRIVED AND classSubjectId NOT IN ($NOT_THERE) ORDER BY at") abstract suspend fun marksToSend(user: String): List<MarkChange>
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putMark(row: MarkChange)
    @Query("UPDATE mark_changes SET tried = :tried WHERE changeId = :id") abstract suspend fun markTried(id: String, tried: String)
    @Query("UPDATE mark_changes SET state = 'sent', tried = '' WHERE changeId = :id") abstract suspend fun markSent(id: String): Int
    @Query("UPDATE mark_changes SET base = :base, tried = '' WHERE userId = :user AND enrollmentId = :enrollment AND classSubjectId = :subject AND termNo = :term") abstract suspend fun markBase(user: String, enrollment: String, subject: String, term: Int, base: String)
    @Query("UPDATE mark_changes SET state = :state, problem = :problem, theirs = :theirs, theirName = :name WHERE changeId = :id") abstract suspend fun markProblem(id: String, state: String, problem: String?, theirs: String?, name: String?)
    /** Marks that the school does not have, or did not take. */
    @Query("SELECT count(*) FROM mark_changes WHERE userId = :user AND sectionId = :section AND termNo BETWEEN :from AND :to AND state <> 'sent'") abstract suspend fun marksOpen(user: String, section: String, from: Int, to: Int): Int
    @Query("SELECT count(*) FROM diary_changes WHERE userId = :user AND sectionId = :section AND date = :date AND state <> 'sent'") abstract suspend fun diaryOpen(user: String, section: String, date: String): Int
    @Query("DELETE FROM mark_changes WHERE changeId = :id") abstract suspend fun removeMark(id: String)

    @Query("SELECT * FROM diary_changes WHERE userId = :user ORDER BY date, room, subject") abstract fun watchDiary(user: String): Flow<List<DiaryChange>>
    @Query("SELECT * FROM diary_changes WHERE userId = :user AND sectionId = :section AND date = :date AND subjectId = :subject") abstract suspend fun homework(user: String, section: String, date: String, subject: String): DiaryChange?
    @Query("SELECT * FROM diary_changes WHERE userId = :user AND state = :state ORDER BY at") abstract suspend fun diary(user: String, state: String): List<DiaryChange>
    @Query("SELECT * FROM diary_changes WHERE userId = :user AND state = 'waiting' AND sectionId NOT IN ($NOT_THERE) AND subjectId NOT IN ($NOT_THERE) ORDER BY at") abstract suspend fun diaryToSend(user: String): List<DiaryChange>
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putDiary(row: DiaryChange)
    @Query("UPDATE diary_changes SET tried = :tried WHERE changeId = :id") abstract suspend fun diaryTried(id: String, tried: String): Int
    @Query("UPDATE diary_changes SET state = 'sent', tried = NULL WHERE changeId = :id") abstract suspend fun diarySent(id: String): Int
    @Query("UPDATE diary_changes SET base = :base, tried = NULL WHERE userId = :user AND sectionId = :section AND date = :date AND subjectId = :subject") abstract suspend fun diaryBase(user: String, section: String, date: String, subject: String, base: String?)
    @Query("UPDATE diary_changes SET state = :state, problem = :problem, theirs = :theirs WHERE changeId = :id") abstract suspend fun diaryProblem(id: String, state: String, problem: String?, theirs: String?)
    @Query("DELETE FROM diary_changes WHERE changeId = :id") abstract suspend fun removeDiary(id: String)

    @Query("DELETE FROM mark_changes WHERE state = 'sent'") abstract suspend fun forgetSentMarks()
    @Query("DELETE FROM diary_changes WHERE state = 'sent'") abstract suspend fun forgetSentDiary()
}

@Dao
abstract class StudentDao {
    @Query("SELECT * FROM student_steps WHERE userId = :user ORDER BY seq") abstract fun watch(user: String): Flow<List<StudentStep>>
    @Query("SELECT * FROM student_steps WHERE userId = :user ORDER BY seq") abstract suspend fun steps(user: String): List<StudentStep>
    @Query("SELECT * FROM student_steps WHERE userId = :user AND studentId = :student ORDER BY seq") abstract suspend fun steps(user: String, student: String): List<StudentStep>
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun put(step: StudentStep)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun put(steps: List<StudentStep>)
    @Query(NOT_THERE) abstract suspend fun notThere(user: String): List<String>
    @Query("UPDATE student_steps SET tried = 1 WHERE changeId = :id") abstract suspend fun tried(id: String): Int
    @Query("UPDATE student_steps SET state = 'sent', answer = :answer WHERE changeId = :id") abstract suspend fun sent(id: String, answer: String?)
    @Query("UPDATE student_steps SET state = :state, problem = :problem, theirs = :theirs, tried = 0 WHERE changeId = :id") abstract suspend fun problem(id: String, state: String, problem: String, theirs: String?)
    @Query("DELETE FROM student_steps WHERE changeId = :id") abstract suspend fun remove(id: String)
    @Query("DELETE FROM student_steps WHERE userId = :user AND studentId = :student") abstract suspend fun removeAll(user: String, student: String)
    @Query("DELETE FROM student_steps WHERE state = 'sent'") abstract suspend fun forgetSent()

    @Query("SELECT * FROM reserved_numbers WHERE userId = :user AND sessionId = :session ORDER BY position") abstract suspend fun numbers(user: String, session: String): List<ReservedNumber>
    @Query("SELECT * FROM reserved_cards WHERE userId = :user LIMIT :limit") abstract suspend fun cards(user: String, limit: Int): List<ReservedStudent>
    @Query("SELECT COUNT(*) FROM reserved_cards WHERE userId = :user") abstract suspend fun countCards(user: String): Int
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putNumbers(rows: List<ReservedNumber>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putCards(rows: List<ReservedStudent>)
    @Query("DELETE FROM reserved_numbers WHERE userId = :user AND number = :number") abstract suspend fun useNumber(user: String, number: String)
    @Query("DELETE FROM reserved_numbers WHERE userId = :user AND sessionId != :session") abstract suspend fun dropOtherSessions(user: String, session: String)
    @Query("DELETE FROM reserved_cards WHERE studentId = :student") abstract suspend fun useCard(student: String)

    /** New students with what was taken for them out of the store: all or nothing. */
    @Transaction
    open suspend fun add(steps: List<StudentStep>, numbers: List<String>) {
        put(steps)
        steps.forEach { useCard(it.studentId) }
        numbers.forEach { useNumber(steps.first().userId, it) }
    }
}

@Dao
abstract class SetupDao {
    @Query("SELECT * FROM setup_steps WHERE userId = :user ORDER BY seq") abstract fun watch(user: String): Flow<List<SetupStep>>
    @Query("SELECT * FROM setup_steps WHERE userId = :user ORDER BY seq") abstract suspend fun steps(user: String): List<SetupStep>
    /** For network threads. */
    @Query("SELECT * FROM setup_steps WHERE userId = :user ORDER BY seq") abstract fun now(user: String): List<SetupStep>
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun put(steps: List<SetupStep>)
    @Query("UPDATE setup_steps SET state = 'sent', sentAt = :at, body = :body WHERE changeId = :id") abstract suspend fun sent(id: String, at: Long, body: String?)
    @Query("UPDATE setup_steps SET state = :state, problem = :problem, theirs = :theirs WHERE changeId = :id") abstract suspend fun problem(id: String, state: String, problem: String, theirs: String?)
    @Query("DELETE FROM setup_steps WHERE changeId = :id") abstract suspend fun remove(id: String)
    @Query("DELETE FROM setup_steps WHERE state = 'sent'") abstract suspend fun forgetSent()
    @Query("DELETE FROM setup_steps WHERE state = 'sent' AND sentAt < :before") abstract suspend fun forgetSent(before: Long)

    /** In the same place of the order. */
    @Transaction
    open suspend fun replace(id: String, step: SetupStep) {
        remove(id)
        put(listOf(step))
    }
}

@Dao
interface SendDao {
    @Query("SELECT * FROM send_steps WHERE userId = :user ORDER BY seq") fun watch(user: String): Flow<List<SendStep>>
    @Query("SELECT * FROM send_steps WHERE userId = :user ORDER BY seq") suspend fun steps(user: String): List<SendStep>
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(step: SendStep)
    @Query("UPDATE send_steps SET state = :state, problem = :problem WHERE changeId = :id") suspend fun state(id: String, state: String, problem: String?)
    @Query("DELETE FROM send_steps WHERE changeId = :id") suspend fun remove(id: String)
}

@Database(entities = [SectionRow::class, RosterRow::class, KnownEntry::class, SavedDay::class, WaitingEntry::class, DayToSave::class, WithoutEntry::class, Correction::class, AnswerRow::class, MarkChange::class, DiaryChange::class, StudentStep::class, SetupStep::class, SendStep::class, ReservedNumber::class, ReservedStudent::class], version = 6, autoMigrations = [AutoMigration(1, 2), AutoMigration(2, 3), AutoMigration(3, 4), AutoMigration(4, 5), AutoMigration(5, 6)])
@TypeConverters(Converters::class)
abstract class SchoolDatabase : RoomDatabase() {
    abstract fun attendance(): AttendanceDao
    abstract fun answers(): AnswerDao
    abstract fun changes(): ChangeDao
    abstract fun students(): StudentDao
    abstract fun setup(): SetupDao
    abstract fun sends(): SendDao
}
