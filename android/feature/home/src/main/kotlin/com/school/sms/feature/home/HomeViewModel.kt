package com.school.sms.feature.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.DiaryChange
import com.school.sms.core.database.DiaryStore
import com.school.sms.core.database.Keeper
import com.school.sms.core.database.MarkChange
import com.school.sms.core.database.MarkText
import com.school.sms.core.database.MarksStore
import com.school.sms.core.database.Uploads
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.AuthApi
import com.school.sms.core.network.api.HomeApi
import com.school.sms.core.network.api.HomeSummary
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.all
import com.school.sms.core.network.notRunning
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.fromPhone
import com.school.sms.core.ui.SchoolTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import javax.inject.Inject

sealed interface TodayState {
    data object Loading : TodayState
    data class Failed(val offline: Boolean) : TodayState
    /** [onPhone]: without internet, so this is what the phone itself knows. [year]: today is not in it, so there is nothing to mark. */
    data class Loaded(val status: AttendanceDayStatus, val onPhone: Boolean = false, val year: Session? = null) : TodayState
}

/** Everything that waits on this phone, that a person has to look at, and that was marked twice. [late]: something waits for more than a day. */
data class PhoneState(val waiting: Int = 0, val refused: Int = 0, val twice: Int = 0, val late: Boolean = false)

/** What was entered on this phone counts as done, although the school does not have it yet. */
internal fun HomeSummary.with(marks: List<MarkChange>, homework: List<DiaryChange>, today: String): HomeSummary {
    fun List<MarkChange>.new() = count { it.base == MarkText.NONE && it.value != MarkText.NONE && (it.state == ChangeState.WAITING || it.state == ChangeState.SENT) }
    return copy(
        marks = this.marks.map { m -> m.copy(left = (m.left - marks.filter { it.sectionId == m.sectionId && it.termNo == m.termNo && it.classSubjectId == m.classSubjectId }.new()).coerceAtLeast(0)) }.filter { it.left > 0 },
        // Kept from another day, nothing is written yet today.
        diary = diary.map { d ->
            val new = homework.count { it.sectionId == d.sectionId && it.date == today && it.base == null && it.line != null && it.state == ChangeState.WAITING }
            d.copy(written = ((if (date == today) d.written else 0) + new).coerceAtMost(d.subjects))
        },
    )
}

@HiltViewModel
class HomeViewModel @Inject constructor(
    private val store: AttendanceStore, private val auth: AuthApi, private val home: HomeApi, private val settings: SettingsApi, private val sessions: SessionsApi, private val session: SessionStore,
    private val uploads: Uploads, private val keeper: Keeper, marks: MarksStore, diary: DiaryStore,
) : ViewModel() {
    private val _today = MutableStateFlow<TodayState>(TodayState.Loading)
    val today: StateFlow<TodayState> = _today.asStateFlow()
    private val twice = MutableStateFlow(0)
    val phone: StateFlow<PhoneState> = combine(uploads.pending, twice) { p, twice ->
        PhoneState(p.waiting, p.problems, twice, late = p.oldest?.let { Duration.between(it, Instant.now()) > Duration.ofDays(1) } == true)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), PhoneState())
    private val _work = MutableStateFlow<HomeSummary?>(null)

    /** What is left to do. Null until the server has said it once; the screen then shows the rest. */
    val work: StateFlow<HomeSummary?> = combine(_work, marks.changes, diary.changes) { w, m, d -> w?.with(m, d, "${SchoolTime.today()}") }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)
    private var job: Job? = null

    /** Called whenever the screen comes back. What is shown stays until there is an answer. [quietly]: also a failure stays until then. */
    fun refresh(quietly: Boolean = false) {
        if (quietly && job?.isActive == true) return
        job?.cancel()
        if (!quietly && _today.value is TodayState.Failed) _today.value = TodayState.Loading
        job = viewModelScope.launch {
            // What the phone knows comes at once: the server may take a minute to wake up.
            if (_today.value !is TodayState.Loaded) own()?.let { _today.value = it }
            if (_work.value == null) fromPhone { home.getHome() }?.let { _work.value = it }
            uploads.upload() // first, so that the counts below include it
            val r = store.loadDayStatus()
            _today.value = when (r) {
                is ApiResult.Success -> TodayState.Loaded(r.value, year = if (r.value.sections.isEmpty()) (apiCall { sessions.all() } as? ApiResult.Success)?.value?.notRunning(SchoolTime.today()) else null)
                is ApiResult.Failure -> own().takeIf { r.error == ApiFailure.Offline } ?: TodayState.Failed(offline = r.error == ApiFailure.Offline)
            }
            (apiCall { home.getHome() } as? ApiResult.Success)?.let { _work.value = it.value }
            if (r !is ApiResult.Success) return@launch
            (apiCall { auth.getMe() } as? ApiResult.Success)?.let { session.update(it.value) }
            (store.markedTwice() as? ApiResult.Success)?.let { twice.value = it.value.pagination.total }
            // So that cards can be scanned and classes opened without internet.
            store.fetchAhead(r.value.sections.map { it.sectionId }, SchoolTime.today().toString())
            keeper.start()
        }
    }

    private suspend fun own(): TodayState.Loaded? {
        val today = SchoolTime.today()
        val off = fromPhone { settings.getAttendanceSettings() }?.weeklyOff.orEmpty()
        return store.dayStatus("$today", today.dayOfWeek.value % 7 in off)?.let { TodayState.Loaded(it, onPhone = true) }
    }
}
