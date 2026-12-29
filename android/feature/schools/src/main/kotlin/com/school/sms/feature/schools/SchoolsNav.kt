package com.school.sms.feature.schools

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.PageViewModel

/** Draws the platform owner's screen of [route]; false when the route is not one of them. [onOpen] takes a path. */
@Composable
fun SchoolsRoute(route: Route, onOpen: (String) -> Unit, onBack: () -> Unit, onSignOut: () -> Unit, onLanguage: (String) -> Unit): Boolean {
    when (route) {
        Route.Schools -> Loaded(hiltViewModel<SchoolsViewModel>()) { m, s -> SchoolsScreen(s, { onOpen(Route.School.path(it)) }, m::refresh, onSignOut, onLanguage) }
        Route.School -> Loaded(hiltViewModel<SchoolViewModel>()) { m, s ->
            val login by m.login.collectAsStateWithLifecycle()
            SchoolScreen(s, login, SchoolActions(m::create, m::addAdmin, m::newPassword, m::clearMessage), onBack, m::refresh)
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
