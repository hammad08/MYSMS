package com.school.sms.core.network

import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.StaffApi
import com.school.sms.core.network.api.SubjectsApi
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate

const val PAGE = 200

/** The whole list, however many pages the server makes of it. */
suspend fun <P, T> all(page: suspend (Int) -> P, rows: (P) -> List<T>, pagination: (P) -> Pagination): List<T> {
    val list = mutableListOf<T>()
    var n = 1
    while (true) {
        val p = page(n)
        list += rows(p)
        if (n++ >= pagination(p).totalPages) return list
    }
}

suspend fun SessionsApi.all() = all({ listSessions(it, PAGE) }, { it.data }, { it.pagination })
/** The current school year when [today] is not in it: then there is no attendance and no diary, whatever classes there are. */
fun List<Session>.notRunning(today: LocalDate): Session? = find { it.isCurrent }?.takeIf { "$today" < it.startDate || "$today" > it.endDate }
suspend fun ClassesApi.all(session: String) = all({ listSchoolClasses(it, PAGE, session) }, { it.data }, { it.pagination })
suspend fun SubjectsApi.all() = all({ listSubjects(it, PAGE) }, { it.data }, { it.pagination })
suspend fun StaffApi.all() = all({ listTeachers(it, PAGE) }, { it.data }, { it.pagination })

/** The sections of [classes]; the server lists those of older sessions too. */
suspend fun SectionsApi.of(classes: List<SchoolClass>): List<Section> {
    val ids = classes.map { it.id }.toSet()
    return all().filter { it.classId in ids }
}

private suspend fun SectionsApi.all() = all({ listSections(it, PAGE) }, { it.data }, { it.pagination })

/** The classes of the current session with their sections, for a teacher only their own. Empty while there is no session. */
suspend fun currentClasses(sessions: SessionsApi, classes: ClassesApi, sections: SectionsApi): List<Pair<SchoolClass, List<Section>>> {
    return coroutineScope {
        val rooms = async { sections.all() } // at the same time, because every question takes a while
        val list = sessions.all().find { it.isCurrent }?.let { classes.all(it.id) }.orEmpty()
        val byClass = rooms.await().groupBy { it.classId }
        list.map { it to byClass[it.id].orEmpty() }
    }
}
