package com.school.sms.core.database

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
import com.school.sms.core.network.api.AttendanceStatus
import kotlinx.coroutines.flow.Flow

/** Every row belongs to the person who was signed in ([userId]); nobody else on the same phone sees or uploads it. */
@Entity(tableName = "sections", primaryKeys = ["userId", "sectionId"])
data class SectionRow(val userId: String, val sectionId: String, val position: Int, val className: String, val sectionName: String)

@Entity(tableName = "roster", primaryKeys = ["userId", "sectionId", "studentId"])
data class RosterRow(val userId: String, val sectionId: String, val studentId: String, val position: Int, val rollNo: Int?, val name: String)

/** An entry that the server is known to have. */
@Entity(tableName = "known_entries", primaryKeys = ["userId", "studentId", "date"], indices = [Index("userId", "sectionId", "date")])
data class KnownEntry(val userId: String, val studentId: String, val date: String, val sectionId: String, val entryId: String, val status: AttendanceStatus, val markedAt: String)

/** A day that the server is known to count as taken. */
@Entity(tableName = "saved_days", primaryKeys = ["userId", "sectionId", "date"])
data class SavedDay(val userId: String, val sectionId: String, val date: String)

/**
 * Saved on this phone, not on the server yet. [problem] is the reason why the server refused it; it is then not sent again.
 * One row per child and day: saving again replaces it.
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
)

internal class Converters {
    @TypeConverter fun status(value: String) = AttendanceStatus.entries.first { it.value == value }
    @TypeConverter fun text(status: AttendanceStatus) = status.value
}

@Dao
abstract class AttendanceDao {
    @Query("SELECT * FROM sections WHERE userId = :user ORDER BY position") abstract suspend fun sections(user: String): List<SectionRow>
    @Query("SELECT * FROM roster WHERE userId = :user AND sectionId = :section ORDER BY position") abstract suspend fun roster(user: String, section: String): List<RosterRow>
    @Query("SELECT * FROM known_entries WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun known(user: String, section: String, date: String): List<KnownEntry>
    @Query("SELECT EXISTS(SELECT 1 FROM saved_days WHERE userId = :user AND sectionId = :section AND date = :date)") abstract suspend fun isSaved(user: String, section: String, date: String): Boolean
    @Query("SELECT * FROM waiting WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun waiting(user: String, section: String, date: String): List<WaitingEntry>

    @Query("SELECT * FROM waiting WHERE userId = :user ORDER BY date, sectionId, rollNo, studentName") abstract fun watchAll(user: String): Flow<List<WaitingEntry>>
    @Query("SELECT * FROM waiting WHERE userId = :user AND problem IS NULL ORDER BY recordedAt LIMIT :limit") abstract suspend fun toSend(user: String, limit: Int): List<WaitingEntry>
    @Query("SELECT COUNT(*) FROM waiting WHERE userId = :user AND problem IS NULL") abstract suspend fun countToSend(user: String): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putSections(rows: List<SectionRow>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putRoster(rows: List<RosterRow>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putKnown(rows: List<KnownEntry>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putSavedDay(row: SavedDay)
    @Insert(onConflict = OnConflictStrategy.REPLACE) abstract suspend fun putWaiting(rows: List<WaitingEntry>)

    @Query("DELETE FROM sections WHERE userId = :user") abstract suspend fun clearSections(user: String)
    @Query("DELETE FROM roster WHERE userId = :user AND sectionId = :section") abstract suspend fun clearRoster(user: String, section: String)
    @Query("DELETE FROM known_entries WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun clearKnown(user: String, section: String, date: String)
    @Query("DELETE FROM saved_days WHERE userId = :user AND sectionId = :section AND date = :date") abstract suspend fun clearSavedDay(user: String, section: String, date: String)
    @Query("DELETE FROM waiting WHERE clientUuid = :id") abstract suspend fun removeWaiting(id: String): Int
    @Query("DELETE FROM waiting WHERE userId = :user AND studentId IN (:students) AND date = :date") abstract suspend fun removeWaiting(user: String, students: List<String>, date: String)
    @Query("UPDATE waiting SET problem = :problem WHERE clientUuid = :id") abstract suspend fun setProblem(id: String, problem: String)

    @Query("DELETE FROM sections WHERE userId = :user") protected abstract suspend fun dropSections(user: String)
    @Query("DELETE FROM roster WHERE userId = :user") protected abstract suspend fun dropRosters(user: String)
    @Query("DELETE FROM known_entries WHERE userId = :user") protected abstract suspend fun dropKnown(user: String)
    @Query("DELETE FROM saved_days WHERE userId = :user") protected abstract suspend fun dropDays(user: String)

    @Transaction
    open suspend fun replaceSections(user: String, rows: List<SectionRow>) {
        clearSections(user)
        putSections(rows)
    }

    /** What the server says about one class and day takes the place of what was known before. */
    @Transaction
    open suspend fun replaceDay(user: String, section: String, date: String, roster: List<RosterRow>, known: List<KnownEntry>, saved: Boolean) {
        clearRoster(user, section)
        putRoster(roster)
        clearKnown(user, section, date)
        putKnown(known)
        clearSavedDay(user, section, date)
        if (saved) putSavedDay(SavedDay(user, section, date))
    }

    /** The answer to one upload, all or nothing. A row that was saved again during the upload has a new id and stays. */
    @Transaction
    open suspend fun settle(known: List<KnownEntry>, days: Set<SavedDay>, done: List<String>, problems: Map<String, String>) {
        putKnown(known)
        days.forEach { putSavedDay(it) }
        done.forEach { removeWaiting(it) }
        problems.forEach { (id, reason) -> setProblem(id, reason) }
    }

    /** Names of children do not stay on the phone after signing out. Entries that wait to be uploaded do. */
    @Transaction
    open suspend fun forgetLists(user: String) {
        dropSections(user)
        dropRosters(user)
        dropKnown(user)
        dropDays(user)
    }
}

@Database(entities = [SectionRow::class, RosterRow::class, KnownEntry::class, SavedDay::class, WaitingEntry::class], version = 1)
@TypeConverters(Converters::class)
abstract class SchoolDatabase : RoomDatabase() {
    abstract fun attendance(): AttendanceDao
}
