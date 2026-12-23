package com.school.sms.feature.diary

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.ui.nav.Route

/** Draws the diary when [route] is its page; false for any other route. [onOpen] takes a path. */
@Composable
fun DiaryRoute(route: Route, me: Me, onOpen: (String) -> Unit, onBack: () -> Unit): Boolean {
    if (route != Route.DiaryPicker) return false
    val model = hiltViewModel<DiaryViewModel>()
    val state by model.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        model.refresh()
        onPauseOrDispose { }
    }
    val status: ((String) -> Unit)? = if (me.role == Role.ADMIN) ({ onOpen(Route.SendReportsStatus.path(it)) }) else null
    DiaryScreen(state, DiaryActions(model::choose, model::open, model::write, model::save, model::remove, model::send, status, model::refresh), onBack)
    return true
}
