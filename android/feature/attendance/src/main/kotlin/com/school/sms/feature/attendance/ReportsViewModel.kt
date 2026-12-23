package com.school.sms.feature.attendance

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.all
import com.school.sms.core.network.api.AttendanceApi
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.AttendanceEntry
import com.school.sms.core.network.api.AttendanceReportsApi
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.DailyReport
import com.school.sms.core.network.api.MonthlyReport
import com.school.sms.core.network.api.SectionDayStatus
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.StudentAttendanceReport
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.ui.SchoolTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

enum class ReportKind { DAY, MONTH, STUDENT }

data class Pupil(val id: String, val name: String)

/** The report in [day], [month] or [student] always belongs to what is chosen; it is null while that is being fetched. */
data class ReportsState(
    val kind: ReportKind = ReportKind.DAY,
    val today: LocalDate = SchoolTime.today(),
    val date: LocalDate = today,
    val yearMonth: YearMonth = YearMonth.from(today),
    /** The student report covers the session so far, not one month. */
    val wholeSession: Boolean = false,
    val sections: List<SectionDayStatus> = emptyList(),
    val section: SectionDayStatus? = null,
    /** The children of [section], to choose from. */
    val pupils: List<Pupil>? = null,
    val pupil: Pupil? = null,
    val choosing: Boolean = false,
    val weeklyOff: Set<DayOfWeek> = setOf(DayOfWeek.SUNDAY),
    val day: AttendanceDayStatus? = null,
    val month: MonthlyReport? = null,
    val student: StudentAttendanceReport? = null,
    /** One class on [date], opened from the day report. */
    val opened: SectionDayStatus? = null,
    val names: DailyReport? = null,
    val loading: Boolean = true,
    @StringRes val failure: Int? = null,
    val busy: Boolean = false,
    @StringRes val message: Int? = null,
)

/** "67%". A child who missed a day never gets 100%. */
internal fun wholePercent(p: String): String {
    val exact = BigDecimal(p)
    val whole = exact.setScale(0, RoundingMode.HALF_UP)
    return "${if (whole.toInt() == 100 && exact < whole) 99 else whole}%"
}

internal class MonthSum(val month: YearMonth, entries: List<AttendanceEntry>) {
    val count: Map<AttendanceStatus, Int> = AttendanceStatus.entries.associateWith { s -> entries.count { it.status == s } }

    /** The same sum as the server's: leave days are left out. */
    val percentage: String? = run {
        val here = count.getValue(AttendanceStatus.PRESENT) + count.getValue(AttendanceStatus.LATE)
        val days = here + count.getValue(AttendanceStatus.ABSENT)
        if (days == 0) null else BigDecimal(here * 100).divide(BigDecimal(days), 2, RoundingMode.HALF_UP).toPlainString()
    }
}

internal fun byMonth(entries: List<AttendanceEntry>): List<MonthSum> =
    entries.groupBy { YearMonth.from(LocalDate.parse(it.date)) }.toSortedMap(reverseOrder()).map { (m, list) -> MonthSum(m, list) }

@HiltViewModel
class ReportsViewModel @Inject constructor(
    private val attendance: AttendanceApi, private val reports: AttendanceReportsApi, private val students: StudentsApi, private val settings: SettingsApi,
) : ViewModel() {
    private val _state = MutableStateFlow(ReportsState())
    val state: StateFlow<ReportsState> = _state.asStateFlow()
    private var loading: Job? = null
    private var listing: Job? = null
    private var weeklyOffKnown = false

    /** When the screen comes back. If it stayed open overnight, "today" moves on. */
    fun refresh() {
        val now = SchoolTime.today()
        val s = _state.value
        if (now == s.today) return load()
        show { copy(today = now, date = if (date == today) now else date, yearMonth = if (yearMonth == YearMonth.from(today)) YearMonth.from(now) else yearMonth) }
    }

    fun kind(kind: ReportKind) = show { copy(kind = kind, choosing = false, wholeSession = false) }

    fun date(date: LocalDate) = show { copy(date = minOf(date, today)) }

    fun month(month: YearMonth) = show { copy(yearMonth = minOf(month, YearMonth.from(today)), wholeSession = false) }

    fun wholeSession() = show { copy(wholeSession = true) }

    fun choose(show: Boolean) {
        _state.update { it.copy(choosing = show, message = null) }
        if (show) list()
    }

    /** For the month this is the whole choice; for a student the names of the class follow. */
    fun section(section: SectionDayStatus) {
        if (_state.value.kind == ReportKind.MONTH) return show { copy(section = section, pupils = pupils.takeIf { section.sectionId == this.section?.sectionId }, choosing = false) }
        _state.update { it.copy(section = section, pupils = null, message = null) }
        list()
    }

    fun pupil(pupil: Pupil) = show { copy(kind = ReportKind.STUDENT, pupil = pupil, choosing = false) }

    /** Who was absent, late or on leave in one class. */
    fun open(section: SectionDayStatus?) {
        listing?.cancel()
        _state.update { it.copy(opened = section, names = null, message = null) }
        if (section == null) return
        val date = _state.value.date.toString()
        listing = viewModelScope.launch {
            when (val r = apiCall { reports.getDailyAttendance(section.sectionId, date) }) {
                is ApiResult.Success -> _state.update { it.copy(names = r.value) }
                is ApiResult.Failure -> _state.update { it.copy(message = text(r.error)) }
            }
        }
    }

    /** The table for Excel that belongs to the month or the student on the screen. */
    fun file(then: (ByteArray) -> Unit) {
        val s = _state.value
        if (s.busy) return
        _state.update { it.copy(busy = true, message = null) }
        viewModelScope.launch {
            val r = apiCall {
                withContext(Dispatchers.IO) {
                    when {
                        s.kind == ReportKind.MONTH -> reports.getMonthlyAttendanceCsv(s.section!!.sectionId, s.yearMonth.toString())
                        // The dates of the report on the screen, so that both show the same days.
                        else -> reports.getStudentAttendanceCsv(s.pupil!!.id, s.student!!.from, s.student.to)
                    }.use { it.bytes() }
                }
            }
            _state.update { it.copy(busy = false, message = (r as? ApiResult.Failure)?.let { f -> text(f.error) }) }
            if (r is ApiResult.Success) then(r.value)
        }
    }

    fun fileSaved(ok: Boolean) = _state.update { it.copy(message = if (ok) R.string.rep_file_saved else R.string.rep_file_failed) }

    private fun show(change: ReportsState.() -> ReportsState) {
        _state.update { it.change().copy(day = null, month = null, student = null, message = null) }
        load()
    }

    private fun list() {
        val s = _state.value
        val section = s.section ?: return
        if (s.kind != ReportKind.STUDENT || s.pupils != null) return
        listing?.cancel()
        listing = viewModelScope.launch {
            val r = apiCall { all({ students.listStudents(it, 200, sectionId = section.sectionId) }, { it.data }, { it.pagination }) }
            _state.update {
                when (r) {
                    is ApiResult.Success -> it.copy(pupils = r.value.sortedBy { p -> p.rollNo ?: Int.MAX_VALUE }.map { p -> Pupil(p.id, p.name) })
                    is ApiResult.Failure -> it.copy(message = text(r.error))
                }
            }
        }
    }

    private fun load() {
        loading?.cancel()
        _state.update { it.copy(loading = true, failure = null) }
        loading = viewModelScope.launch {
            val r = apiCall {
                if (_state.value.sections.isEmpty()) {
                    val rooms = attendance.getAttendanceStatus(null).sections
                    // A teacher with one class starts in it.
                    _state.update { it.copy(sections = rooms, section = it.section ?: rooms.singleOrNull()) }
                }
                if (!weeklyOffKnown) {
                    val off = settings.getAttendanceSettings().weeklyOff
                    _state.update { it.copy(weeklyOff = off.map { d -> DayOfWeek.of(if (d == 0) 7 else d) }.toSet()) }
                    weeklyOffKnown = true
                }
                fetch()
            }
            // A report that is on the screen stays there when it cannot be fetched again.
            _state.update {
                val shown = it.day != null || it.month != null || it.student != null
                it.copy(loading = false, failure = (r as? ApiResult.Failure)?.let { f -> text(f.error) }.takeUnless { shown })
            }
        }
    }

    private suspend fun fetch() {
        val s = _state.value
        when (s.kind) {
            ReportKind.DAY -> attendance.getAttendanceStatus(s.date.toString()).let { r -> _state.update { it.copy(day = r) } }
            ReportKind.MONTH ->
                if (s.section == null) choose(true)
                else reports.getMonthlyAttendance(s.section.sectionId, s.yearMonth.toString()).let { r -> _state.update { it.copy(month = r) } }
            ReportKind.STUDENT ->
                if (s.pupil == null) choose(true)
                else {
                    val from = if (s.wholeSession) null else s.yearMonth.atDay(1).toString()
                    val to = if (s.wholeSession) s.today else minOf(s.yearMonth.atEndOfMonth(), s.today)
                    reports.getStudentAttendance(s.pupil.id, from, to.toString()).let { r -> _state.update { it.copy(student = r) } }
                }
        }
    }

    private fun text(e: ApiFailure) = if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected
}
