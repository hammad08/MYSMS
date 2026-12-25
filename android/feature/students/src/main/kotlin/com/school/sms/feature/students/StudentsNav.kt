package com.school.sms.feature.students

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.printPdf

/** Draws the student screen of [route]; false when the route is not one of them. [onOpen] takes a path, [onList] goes back to the list. */
@Composable
fun StudentsRoute(route: Route, id: String?, me: Me, onOpen: (String) -> Unit, onList: () -> Unit, onBack: () -> Unit): Boolean {
    val admin = me.role == Role.ADMIN
    when (route) {
        Route.StudentList, Route.StudentsUnreachable -> {
            val model = hiltViewModel<StudentsViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            val refresh = { model.refresh(route == Route.StudentsUnreachable); Unit }
            OnResume(refresh)
            StudentsScreen(
                state, admin,
                StudentsActions(model::search, model::choose, model::next, { onOpen(Route.StudentProfile.path(it)) }, { onOpen(Route.StudentAdd.path(state.section?.id ?: NO_SECTION)) }, refresh, { onOpen(Route.StudentImportCsv.path()) }), onBack,
            )
        }
        Route.StudentImportCsv -> {
            val model = hiltViewModel<ImportViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            ImportRoute(model, state, onBack)
        }
        Route.StudentProfile -> {
            val model = hiltViewModel<StudentViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            StudentScreen(state, admin, { onOpen(Route.StudentEdit.path(id!!)) }, { onOpen(Route.StudentQrCard.path(id!!)) }, { onOpen(Route.StudentProfile.path(it)) }, onBack, model::refresh, model::drop, model::insist)
        }
        Route.StudentAdd, Route.StudentEdit, Route.StudentContact -> {
            val model = hiltViewModel<StudentFormViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            StudentFormScreen(state, { model.save(it, onBack) }, { model.remove(onList) }, onBack, model::refresh, toParent = route == Route.StudentContact)
        }
        Route.StudentQrCard -> {
            val model = hiltViewModel<CardViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            val context = LocalContext.current
            val name = stringResource(R.string.card_title)
            OnResume(model::refresh)
            CardScreen(state, me.schoolName.orEmpty(), { everyone -> model.sheet(everyone, { it.pdf(context) }) { context.printPdf(name, it) } }, model::replace, onBack, model::refresh)
        }
        else -> return false
    }
    return true
}

@Composable
private fun OnResume(refresh: () -> Unit) = LifecycleResumeEffect(Unit) {
    refresh()
    onPauseOrDispose { }
}
