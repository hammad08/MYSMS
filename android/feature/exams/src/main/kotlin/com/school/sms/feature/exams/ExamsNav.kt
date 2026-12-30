package com.school.sms.feature.exams

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.isSendingOn
import com.school.sms.core.network.api.Role
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.printPdf

/** Draws the exam screen of [route]; false when the route is not one of them. [onOpen] takes a path. */
@Composable
fun ExamsRoute(route: Route, me: Me, onOpen: (String) -> Unit, onBack: () -> Unit): Boolean {
    val admin = me.role == Role.ADMIN
    when (route) {
        Route.ExamsTermPicker -> {
            val model = hiltViewModel<ExamsViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            ExamsScreen(
                state, admin,
                ExamsActions(
                    model::room, model::term, { onOpen(Route.ExamsMarksEntry.path("${state.term}", state.room!!.id, it)) },
                    { onOpen(Route.ExamsConfig.path(state.room!!.classId)) }, { onOpen(Route.ExamsResults.path("${state.term}", state.room!!.id)) }, model::refresh,
                ),
                onBack,
            )
        }
        Route.ExamsMarksEntry -> {
            val model = hiltViewModel<MarksViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            LifecycleResumeEffect(Unit) {
                model.refresh()
                onPauseOrDispose { model.commit() }
            }
            MarksScreen(state, MarksActions(model::select, model::digit, model::point, model::delete, model::absent, model::next, model::refresh, { model.commit(); onBack() }, model::drop, model::insist))
        }
        Route.ExamsConfig -> {
            val model = hiltViewModel<MaxMarksViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            val refused by model.refused.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            MaxMarksScreen(state, refused, { model.save(it, onBack) }, onBack, model::refresh)
        }
        Route.ExamsGrading -> {
            val model = hiltViewModel<GradingViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            GradingScreen(state, { model.passMark(it, onBack) }, { onOpen(Route.ExamsGradeLimits.pattern) }, onBack, model::refresh)
        }
        Route.ExamsGradeLimits -> {
            val model = hiltViewModel<GradingViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            GradeLimitsScreen(state, { model.limits(it, onBack) }, onBack, model::refresh)
        }
        Route.ExamsResults -> {
            val model = hiltViewModel<ResultsViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            val waiting by model.waiting.collectAsStateWithLifecycle()
            val locking by model.locking.collectAsStateWithLifecycle()
            val context = LocalContext.current
            val name = stringResource(R.string.results_title)
            OnResume(model::refresh)
            ResultsScreen(
                state, admin,
                ResultsActions(
                    { onOpen(Route.ExamsStudentReport.path("${state.data!!.termNo}", it)) }, { model.pdf({ it.pdf(context) }) { context.printPdf(name, it) } }, model::lock, model::unlock, model::clearMessage, model::refresh,
                    { onOpen(Route.SendReportsOf.path("${state.data!!.termNo}", state.data!!.sectionId)) }.takeIf { admin || "results.send_scoped" in me.permissions }, me.isSendingOn,
                ),
                waiting, locking, onBack,
            )
        }
        Route.ExamsStudentReport -> {
            val model = hiltViewModel<StudentResultViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            val waiting by model.waiting.collectAsStateWithLifecycle()
            val context = LocalContext.current
            val name = state.data?.firstOrNull()?.student?.name.orEmpty()
            OnResume(model::refresh)
            StudentResultScreen(state, model.term, admin, { term -> model.pdf(term, { it.pdf(context) }) { context.printPdf(name, it) } }, onBack, model::refresh, waiting)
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
