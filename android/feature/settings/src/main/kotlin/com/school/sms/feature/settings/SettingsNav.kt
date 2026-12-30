package com.school.sms.feature.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.isSendingOn
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.PageViewModel

/** Draws the settings screen of [route]; false when the route is not one of them. [onOpen] takes a path. */
@Composable
fun SettingsRoute(route: Route, me: Me, onOpen: (String) -> Unit, onBack: () -> Unit, onSignOut: () -> Unit, onLanguage: (String) -> Unit): Boolean {
    when (route) {
        Route.SettingsHome -> Loaded<Overview, OverviewViewModel>(hiltViewModel()) { m, s -> SettingsScreen(s, me, { onOpen(it.pattern) }, onBack, m::refresh, onSignOut, onLanguage) }
        Route.SettingsSchool -> Loaded(hiltViewModel<SchoolViewModel>()) { m, s -> SchoolScreen(s, m::save, onBack, m::refresh) }
        Route.SettingsSessions -> Loaded(hiltViewModel<SessionsViewModel>()) { m, s -> SessionsScreen(s, SessionActions(m::save, m::makeCurrent, m::delete, m::clearMessage), onBack, m::refresh) }
        Route.SettingsStructure -> Loaded(hiltViewModel<ClassesViewModel>()) { m, s ->
            ClassesScreen(s, ClassActions(m::addClass, m::renameClass, m::deleteClass, m::addSection, m::renameSection, m::deleteSection, m::clearMessage), { onOpen(Route.SettingsSessions.pattern) }, { onOpen(Route.SettingsSubjects.pattern) }, onBack, m::refresh)
        }
        Route.SettingsSubjects -> Loaded(hiltViewModel<SubjectsViewModel>()) { m, s -> SubjectsScreen(s, m::add, m::save, m::clearMessage, { onOpen(Route.SettingsStructure.pattern) }, onBack, m::refresh) }
        Route.SettingsTeachers -> Loaded(hiltViewModel<TeachersViewModel>()) { m, s -> TeachersScreen(s, { onOpen(Route.SettingsTeacher.path(it)) }, onBack, m::refresh) }
        Route.SettingsTeacher -> Loaded(hiltViewModel<TeacherViewModel>()) { m, s ->
            TeacherScreen(s, TeacherActions(m::create, m::rename, m::allowSending, m::allowSignIn, m::setPassword, m::give, m::take, m::clearMessage), onBack, m::refresh, me.isSendingOn)
        }
        Route.SettingsLateCutoff -> Loaded(hiltViewModel<AttendanceTimesViewModel>()) { m, s -> AttendanceTimesScreen(s, m::save, onBack, m::refresh) }
        Route.SettingsAdmission -> Loaded(hiltViewModel<NumberingViewModel>()) { m, s -> NumberingScreen(s, m::save, onBack, m::refresh) }
        Route.SettingsAuditLogs -> {
            val model = hiltViewModel<AuditViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            AuditScreen(state, model::filter, model::next, onBack)
        }
        else -> return false
    }
    return true
}

/** Loads again whenever the screen comes back, because a screen opened from it may have changed something. */
@Composable
private fun <T, M : PageViewModel<T>> Loaded(model: M, content: @Composable (M, PageState<T>) -> Unit) {
    val state by model.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        model.refresh()
        onPauseOrDispose { }
    }
    content(model, state)
}
