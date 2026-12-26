package com.school.sms.core.database

import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

enum class UploadOutcome { DONE, OFFLINE, SIGNED_OUT }

fun interface UploadScheduler {
    /** Asks the phone to upload once there is internet, also when the app is closed. */
    fun schedule()

    /** Uploads right away without anybody waiting for it, and later when that fails. */
    fun soon() = schedule()
}

/** What waits on this phone, and what a person has to look at. [oldest]: since when something waits. */
data class Pending(val waiting: Int = 0, val problems: Int = 0, val oldest: Instant? = null)

/** No answer, or one that says nothing about what was sent: it is kept and sent again. */
val ApiFailure.isPassing get() = this !is ApiFailure.Refused || status >= 500 || status == 429 || status == 408
internal val ApiFailure.isSignedOut get() = this is ApiFailure.Refused && status == 401

@OptIn(ExperimentalCoroutinesApi::class)
internal fun <T> SessionStore.forUser(rows: (String) -> Flow<List<T>>): Flow<List<T>> =
    state.map { (it as? SessionState.SignedIn)?.me?.id }.distinctUntilChanged().flatMapLatest { user -> if (user == null) flowOf(emptyList()) else rows(user) }

/** Everything that was entered on this phone and that the school does not have yet. */
@Singleton
class Uploads @Inject constructor(private val setup: SetupStore, private val sends: SendsStore, private val students: StudentsStore, private val attendance: AttendanceStore, private val marks: MarksStore, private val diary: DiaryStore, private val answers: AnswerDao, private val changes: ChangeDao, private val lists: AttendanceDao) {
    val pending: Flow<Pending> = combine(students.steps, attendance.waiting, attendance.corrections, marks.changes, diary.changes) { steps, entries, corrections, marks, homework ->
        val waiting = entries.filter { it.problem == null }.map { it.recordedAt } + corrections.filter { it.problem == null }.map { it.at } +
            marks.filter { it.state == ChangeState.WAITING }.map { it.at } + homework.filter { it.state == ChangeState.WAITING }.map { it.at } + steps.filter { it.state == ChangeState.WAITING }.map { it.at }
        val problems = entries.count { it.problem != null } + corrections.count { it.problem != null } + marks.count { it.needsPerson } + homework.count { it.needsPerson } + steps.count { it.needsPerson }
        Pending(waiting.size, problems, waiting.minOfOrNull(Instant::parse))
    }.combine(setup.steps) { p, steps ->
        val waiting = steps.filter { it.state == ChangeState.WAITING }
        Pending(p.waiting + waiting.size, p.problems + steps.count { it.needsPerson }, (waiting.map { Instant.parse(it.at) } + listOfNotNull(p.oldest)).minOrNull())
    }.combine(sends.steps) { p, steps ->
        val waiting = steps.filter { it.state == ChangeState.WAITING }
        Pending(p.waiting + waiting.size, p.problems + steps.count { it.needsPerson }, (waiting.map { Instant.parse(it.at) } + listOfNotNull(p.oldest)).minOrNull())
    }.distinctUntilChanged()

    /** Sends all there is. Safe to call at any time and from anywhere. One kind that cannot be sent now does not hold up the others. Classes go first and then students: the rest may be about new ones. What parents get comes last. */
    suspend fun upload(readBack: Boolean = true): UploadOutcome {
        val outcomes = listOf(setup.upload(), students.upload(readBack), attendance.upload(), marks.upload(readBack), diary.upload(), sends.upload())
        return outcomes.find { it == UploadOutcome.SIGNED_OUT } ?: outcomes.find { it == UploadOutcome.OFFLINE } ?: UploadOutcome.DONE
    }

    /** Something may be waiting from last time. */
    suspend fun resume() {
        setup.resume()
        students.resume()
        attendance.resume()
        marks.resume()
        diary.resume()
        sends.resume()
    }

    /** Nobody is signed in: names and marks do not stay on the phone, except in what still has to be uploaded. */
    suspend fun forget() {
        answers.forgetAll()
        changes.forgetSentMarks()
        students.forgetSent()
        setup.forgetSent()
        changes.forgetSentDiary()
        lists.peopleWithLists().forEach { attendance.forgetLists(it) }
    }
}

val MarkChange.needsPerson get() = state == ChangeState.DIFFERS || state == ChangeState.REFUSED
val DiaryChange.needsPerson get() = state == ChangeState.DIFFERS || state == ChangeState.REFUSED
