package com.school.sms.core.database

import android.content.Context
import com.school.sms.core.network.AnswerStore
import com.school.sms.core.network.Fresh
import com.school.sms.core.network.SavedAnswer
import com.school.sms.core.network.api
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import java.time.Instant
import java.util.UUID
import javax.inject.Singleton

/** Names this installation in the audit log of the server. It says nothing about the phone or the person. */
data class DeviceId(val value: String)

@Module
@InstallIn(SingletonComponent::class)
internal object DatabaseModule {
    @Provides
    @Singleton
    fun database(@ApplicationContext context: Context): SchoolDatabase = openSchoolDatabase(context)

    @Provides
    fun changeDao(db: SchoolDatabase): ChangeDao = db.changes()

    @Provides
    fun studentDao(db: SchoolDatabase): StudentDao = db.students()

    @Provides
    fun setupDao(db: SchoolDatabase): SetupDao = db.setup()

    @Provides
    fun sendDao(db: SchoolDatabase): SendDao = db.sends()

    @Provides @Fresh
    fun setupApi(@Fresh retrofit: Retrofit): SetupApi = retrofit.api()

    @Provides
    fun newcomers(store: StudentsStore): Newcomers = store

    @Provides
    fun answerDao(db: SchoolDatabase): AnswerDao = db.answers()

    @Provides
    @Singleton
    fun answerStore(dao: AnswerDao, setup: SetupDao): AnswerStore = object : AnswerStore {
        private val shown = SetupAnswers(setup, dao)
        override fun shown(user: String, question: String, answer: SavedAnswer?) = shown.show(user, question, answer)
        override fun read(user: String, question: String) = dao.read(user, question)?.let { SavedAnswer(it.body, it.tag, Instant.ofEpochMilli(it.at)) }
        override fun write(user: String, question: String, answer: SavedAnswer) = dao.write(AnswerRow(user, question, answer.body, answer.tag, answer.at.toEpochMilli()))
        override fun delete(user: String, question: String) = dao.delete(user, question)
    }

    @Provides
    fun attendanceDao(db: SchoolDatabase): AttendanceDao = db.attendance()

    @Provides
    @Singleton
    fun uploads(@ApplicationContext context: Context): UploadScheduler = WorkManagerUploads(context)

    @Provides
    @Singleton
    fun deviceId(@ApplicationContext context: Context): DeviceId {
        val prefs = context.getSharedPreferences("app", Context.MODE_PRIVATE)
        return DeviceId(prefs.getString("device", null) ?: UUID.randomUUID().toString().also { prefs.edit().putString("device", it).apply() })
    }
}
