package com.school.sms.feature.whatsapp

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.MessageKind
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.isSendingOn
import com.school.sms.core.ui.nav.Route
import kotlinx.coroutines.delay

private const val WHILE_SENDING_MS = 3_000L
private const val AFTERWARDS_MS = 15_000L

/**
 * Draws the sending screen of [route]; false when the route is not one of them. [onOpen] takes a path. [onHome] goes back to
 * Home and opens the path it is given on top, so that nobody comes back to a form that was sent.
 */
@Composable
fun WhatsappRoute(route: Route, me: Me, onOpen: (String) -> Unit, onHome: (String?) -> Unit, onBack: () -> Unit): Boolean {
    val school = me.schoolName.orEmpty()
    val status = { batch: String? -> onHome(batch?.let { Route.SendReportsStatus.path(it) } ?: Route.AttendanceWaiting.pattern) }
    fun fix(fix: Fix, student: String, message: String?, retry: (String) -> Unit, anew: () -> Unit) = when (fix) {
        Fix.MARKS -> onOpen(Route.ExamsTermPicker.pattern)
        Fix.ADD_NUMBER, Fix.CHANGE_NUMBER, Fix.CONSENT -> onOpen(Route.StudentContact.path(student))
        Fix.RETRY, Fix.RETRY_ANYWAY -> message?.let(retry) ?: Unit
        Fix.SEND_ANEW -> anew()
    }
    val admin = me.role == Role.ADMIN
    // The server refuses it too. A person gets here only if an admin takes the permission away, or WhatsApp is disconnected, while the screen is open.
    val allowed = when (route) {
        Route.SendReportsWizard, Route.SendReportsOf -> me.isSendingOn && me.maySendResults
        Route.SendNoticeWrite, Route.SendNoticeAudience -> me.isSendingOn
        Route.SendReportsStatus -> me.maySendAnything
        else -> true
    }
    if (!allowed) {
        LaunchedEffect(Unit) { onHome(null) }
        return true
    }
    when (route) {
        Route.SendReportsWizard, Route.SendReportsOf -> {
            val model = hiltViewModel<SendReportsViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            SendReportsScreen(
                state, school, admin,
                SendReportsActions(model::session, model::section, model::term, model::toggle, model::all, model::check, { model.send(status) }, { f, student, message -> fix(f, student, message, model::retry, model::refresh) }, model::refresh), onBack,
            )
        }
        Route.SendReportsStatus -> {
            val model = hiltViewModel<StatusViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::resumed)
            val sending = state.data?.sending != false
            val owner = LocalLifecycleOwner.current
            LaunchedEffect(sending) {
                owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                    while (true) {
                        delay(if (sending) WHILE_SENDING_MS else AFTERWARDS_MS)
                        model.refresh()
                    }
                }
            }
            val batch = state.data?.batch
            val again = {
                when (batch?.kind) {
                    MessageKind.NOTICE -> batch.ref.text("notice_id")?.let { onOpen(Route.SendNoticeAudience.path(it)) } ?: Unit
                    MessageKind.DIARY -> onOpen(Route.DiaryPicker.pattern)
                    MessageKind.RESULT, null -> onOpen(Route.SendReportsWizard.pattern)
                }
            }
            StatusScreen(state, admin, StatusActions({ f, m -> fix(f, m.studentId, m.id, model::retry, again) }, model::retryAll, { onOpen(Route.SendNoticeAudience.path(it)) }, { onHome(null) }, model::refresh, me.isSendingOn), onBack)
        }
        Route.SendNoticeCompose -> {
            val model = hiltViewModel<NoticesViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            val act = NoticesActions({ onOpen(Route.SendNoticeWrite.path(it ?: NEW_NOTICE)) }, { onOpen(Route.SendNoticeAudience.path(it)) }, { onOpen(Route.SendReportsStatus.path(it)) }, model::more, model::refresh)
            if (admin) MessagesScreen(state, act, { onOpen(it.pattern) }, me.isSendingOn, onBack) else NoticesScreen(state, me.maySendNotices, act, me.isSendingOn, onBack)
        }
        Route.SendNoticeWrite -> {
            val model = hiltViewModel<WriteNoticeViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            val next = { form: NoticeForm -> model.save(form) { onOpen(Route.SendNoticeAudience.path(it)) } }
            WriteNoticeScreen(state, next.takeIf { me.maySendNotices }, { form -> model.save(form) { onBack() } }, onBack, model::refresh)
        }
        Route.SendNoticeAudience -> {
            val model = hiltViewModel<SendNoticeViewModel>()
            val state by model.state.collectAsStateWithLifecycle()
            OnResume(model::refresh)
            SendNoticeScreen(
                state, school, admin,
                SendNoticeActions(
                    model::kind, model::schoolClass, model::section, model::student, { model.send(status) }, { state.notice?.let { onOpen(Route.SendNoticeWrite.path(it.id)) } },
                    { f, student, message -> fix(f, student, message, model::retry, model::refresh) }, model::refresh,
                ),
                onBack,
            )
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
