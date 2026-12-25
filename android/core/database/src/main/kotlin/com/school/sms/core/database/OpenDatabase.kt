package com.school.sms.core.database

import android.content.Context
import androidx.room.Room
import com.school.sms.core.network.KeystoreSecretStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import java.security.SecureRandom

private const val FILE = "school-safe.db"

/** Versions up to 0.3 kept attendance in this file, which was not encrypted. */
private const val OLD_FILE = "school.db"

/**
 * The names and marks of children are encrypted on the phone. Tests on a computer have no such library; they set "school.database" to
 * "plain", which nobody can do to an installed app.
 */
internal fun openSchoolDatabase(context: Context): SchoolDatabase {
    if (System.getProperty("school.database") == "plain") return Room.databaseBuilder(context, SchoolDatabase::class.java, OLD_FILE).build()
    System.loadLibrary("sqlcipher")
    val key = DatabaseKey(context).read { context.deleteDatabase(FILE) }
    val db = Room.databaseBuilder(context, SchoolDatabase::class.java, FILE).openHelperFactory(SupportOpenHelperFactory(key)).build()
    moveOldFile(context, OLD_FILE, db)
    return db
}

/** Attendance that still waits in the file of an older version goes with it; the lists are fetched again. The file is deleted only after that. */
internal fun moveOldFile(context: Context, file: String, to: SchoolDatabase) {
    if (!context.getDatabasePath(file).exists()) return
    runBlocking(Dispatchers.IO) {
        val old = Room.databaseBuilder(context, SchoolDatabase::class.java, file).build()
        try {
            to.attendance().take(old.attendance().everyWaiting(), old.attendance().everyDayToSave())
        } finally {
            old.close()
        }
        context.deleteDatabase(file)
    }
}

/** A random key, itself encrypted by the keystore of the phone. */
internal class DatabaseKey(context: Context) {
    private val safe = KeystoreSecretStore(context, "database")
    private val open = context.getSharedPreferences("database-open", Context.MODE_PRIVATE)

    /** [lost] runs when the key cannot be read any more: what it protected is gone. In the form that SQLCipher takes as a key and not as a password. */
    fun read(lost: () -> Unit): ByteArray {
        val hex = open.getString("value", null) ?: saved() ?: fresh().also { if (safe.exists) lost(); write(it) }
        return "x'$hex'".toByteArray()
    }

    /** The keystore can be busy for a moment. Work that waits for the internet depends on this key, so it is not given up at once. */
    private fun saved(): String? {
        if (!safe.exists) return null
        repeat(5) { n ->
            safe.read()?.let { return it }
            Thread.sleep(100L * (n + 1))
        }
        return null
    }

    private fun fresh() = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }

    private fun write(hex: String) {
        safe.write(hex)
        // A few phones have no working keystore. Losing a teacher's work would be worse than a key that only Android's app folder protects.
        if (safe.read() != hex) open.edit().putString("value", hex).commit()
    }
}
