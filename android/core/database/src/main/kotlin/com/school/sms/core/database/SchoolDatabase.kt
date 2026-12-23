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

internal class Converters {
    @TypeConverter fun status(value: String?) = value?.let { v -> AttendanceStatus.entries.first { it.value == v } }
    @TypeConverter fun text(status: AttendanceStatus?) = status?.value
    @TypeConverter fun source(value: String) = AttendanceSource.entries.first { it.value == value }
    @TypeConverter fun text(source: AttendanceSource) = source.value
}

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
    @Query("SELECT * FROM waiting WHERE userId = :user AND problem IS NULL ORDER BY recordedAt LIMIT :limit") abstract suspend fun toSend(user: String, limit: Int): List<WaitingEntry>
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

@Database(entities = [SectionRow::class, RosterRow::class, KnownEntry::class, SavedDay::class, WaitingEntry::class, DayToSave::class, WithoutEntry::class], version = 2, autoMigrations = [AutoMigration(1, 2)])
@TypeConverters(Converters::class)
abstract class SchoolDatabase : RoomDatabase() {
    abstract fun attendance(): AttendanceDao
}
