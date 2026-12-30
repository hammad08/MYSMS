package com.school.sms.nav

import androidx.annotation.VisibleForTesting
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.api.Me
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.nav.GuardDecision
import com.school.sms.core.ui.nav.Role
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.nav.RouteCatalog
import com.school.sms.core.ui.nav.RouteGuard
import com.school.sms.core.ui.components.LocalTabRoot
import com.school.sms.core.ui.components.TabBar
import com.school.sms.core.ui.theme.RegisterColors
import com.school.sms.feature.attendance.AttendanceTabRoute
import com.school.sms.feature.attendance.CardCamera
import com.school.sms.feature.attendance.CardsActions
import com.school.sms.feature.attendance.CardsScreen
import com.school.sms.feature.attendance.CardsViewModel
import com.school.sms.feature.attendance.GateScreen
import com.school.sms.feature.attendance.GateViewModel
import com.school.sms.feature.attendance.MarkScreen
import com.school.sms.feature.attendance.MarkViewModel
import com.school.sms.feature.attendance.ReportsRoute
import com.school.sms.feature.attendance.ReportsViewModel
import com.school.sms.feature.attendance.WaitingActions
import com.school.sms.feature.attendance.WaitingScreen
import com.school.sms.feature.attendance.WaitingViewModel
import com.school.sms.feature.auth.LoginScreen
import com.school.sms.feature.auth.LoginViewModel
import com.school.sms.feature.diary.DiaryRoute
import com.school.sms.feature.exams.ExamsRoute
import com.school.sms.feature.home.HomeScreen
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import com.school.sms.feature.home.HomeViewModel
import com.school.sms.feature.home.TodayState
import com.school.sms.feature.scanner.CameraScanner
import com.school.sms.feature.schools.SchoolsRoute
import com.school.sms.feature.settings.SettingsRoute
import com.school.sms.feature.students.STUDENT_ID
import com.school.sms.feature.students.StudentsRoute
import com.school.sms.feature.whatsapp.WhatsappRoute
import java.time.Instant
import com.school.sms.core.network.api.Role as ApiRole
import com.school.sms.core.ui.R as UiR

private const val TRY_AGAIN_MS = 5_000L

/** The role the screens are guarded for. */
private fun roleOf(me: Me?): Role? = when (me?.role) {
    ApiRole.ADMIN -> Role.ADMIN
    ApiRole.TEACHER -> Role.TEACHER
    ApiRole.GATE -> Role.GATE
    ApiRole.SUPER_ADMIN -> Role.OWNER
    null -> null
}

/**
 * Hosts every route in [RouteCatalog]; screens that are not built yet have a stand-in. Every destination is checked
 * against [RouteGuard] for the role in [session]: forbidden screens render nothing and the user is
 * redirected (signed out to Login, gate to Scanner, teacher to Home, the platform owner to Schools). Signing in or out re-runs the check
 * on the current screen and clears the way back.
 */
@Composable
fun AppNavHost(
    session: SessionState,
    onSignOut: () -> Unit,
    onLanguage: (String) -> Unit,
    modifier: Modifier = Modifier,
    /** Not null while the screens show what the phone saved, because the server cannot be reached. */
    savedAt: Instant? = null,
    navController: NavHostController = rememberNavController(),
) {
    val me = (session as? SessionState.SignedIn)?.me
    val role = roleOf(me)
    val currentMe by rememberUpdatedState(me)
    val currentRole by rememberUpdatedState(role)
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentPattern = backStackEntry?.destination?.route

    LaunchedEffect(role, currentPattern) {
        val route = currentPattern?.let(RouteCatalog::fromPattern) ?: return@LaunchedEffect
        val decision = RouteGuard.decide(role, route)
        if (decision is GuardDecision.Redirect) {
            navController.navigate(decision.to.pattern) {
                popUpTo(navController.graph.id) { inclusive = true }
                launchSingleTop = true
            }
        }
    }

    val tabs = RouteCatalog.tabs(role)
    /** To the first screen of a part of the app. The part that is left keeps what was on its screen. */
    fun goTab(tab: Route) {
        if (tab == Route.Home) navController.popBackStack(Route.Home.pattern, inclusive = false, saveState = true)
        else navController.navigate(tab.pattern) {
            popUpTo(Route.Home.pattern) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }
    /** From Home, a part of the app opens as if its tab was tapped. */
    fun go(path: String) = tabs.find { it.pattern == path }?.let(::goTab) ?: navController.navigate(path)

    val selected = RouteCatalog.tabOf(role, currentPattern?.let(RouteCatalog::fromPattern))
    // While something is typed, the keyboard needs the room.
    val showTabs = selected != null && WindowInsets.ime.getBottom(LocalDensity.current) == 0
    Column(modifier) {
        NavHost(
            navController = navController,
            startDestination = RouteGuard.homeFor(role).pattern,
            modifier = Modifier.weight(1f).then(if (showTabs || savedAt != null) Modifier.consumeWindowInsets(WindowInsets.navigationBars.only(WindowInsetsSides.Bottom)) else Modifier),
        ) {
            RouteCatalog.all.forEach { route ->
                composable(route.pattern) { entry ->
                    if (RouteGuard.decide(currentRole, route) != GuardDecision.Allow) {
                        // Forbidden: draw nothing while the redirect effect runs.
                        Box(Modifier)
                    } else {
                        val canGoBack = navController.previousBackStackEntry != null
                        val onBack: (() -> Unit)? = if (canGoBack) ({ navController.popBackStack() }) else null
                        // Remembered: while the screen slides away, something else lies under it.
                        val isTabRoot = remember { route in tabs && navController.previousBackStackEntry?.destination?.route.let { it == null || it == Route.Home.pattern } }
                        CompositionLocalProvider(LocalTabRoot provides isTabRoot) { when (route) {
                            Route.Login -> {
                                val model = hiltViewModel<LoginViewModel>()
                                val state by model.state.collectAsStateWithLifecycle()
                                LoginScreen(state, model::setEmail, model::setPassword, model::signIn, onLanguage)
                            }
                            Route.Home -> currentMe?.let {
                                val model = hiltViewModel<HomeViewModel>()
                                val today by model.today.collectAsStateWithLifecycle()
                                LifecycleResumeEffect(Unit) {
                                    model.refresh()
                                    onPauseOrDispose { }
                                }
                                // The internet may come back while the screen is open.
                                val failed = today.let { t -> t is TodayState.Failed || t is TodayState.Loaded && t.onPhone }
                                val owner = LocalLifecycleOwner.current
                                LaunchedEffect(failed) {
                                    if (failed) owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                                        while (true) {
                                            delay(TRY_AGAIN_MS)
                                            model.refresh(quietly = true)
                                        }
                                    }
                                }
                                val phone by model.phone.collectAsStateWithLifecycle()
                                val work by model.work.collectAsStateWithLifecycle()
                                HomeScreen(it, today, phone, work, ::go, { model.refresh() }, onSignOut, onLanguage)
                            }
                            Route.AttendanceHome -> AttendanceTabRoute(::go) { navController.popBackStack(route.pattern, inclusive = true) }
                            Route.AttendanceTake -> TakeAttendance(scanFirst = false) { navController.popBackStack(route.pattern, inclusive = true) }
                            Route.Scanner -> if (role == Role.GATE) Gate(onSignOut, onLanguage) else ScanCards({ navController.navigate(Route.AttendanceTake.path(it)) }) { navController.popBackStack(route.pattern, inclusive = true) }
                            Route.AttendanceWaiting -> {
                                val model = hiltViewModel<WaitingViewModel>()
                                val state by model.state.collectAsStateWithLifecycle()
                                LifecycleResumeEffect(Unit) {
                                    model.refresh()
                                    onPauseOrDispose { }
                                }
                                WaitingScreen(
                                    state, model::settle, model::remove, { navController.popBackStack(route.pattern, inclusive = true) },
                                    WaitingActions(model::remove, model::drop, model::insist, model::drop, model::insist, model::drop, model::insist, { navController.navigate(Route.StudentEdit.path(it)) }, model::drop, model::insist, model::drop, model::again),
                                )
                            }
                            Route.AttendanceReports -> {
                                val model = hiltViewModel<ReportsViewModel>()
                                val state by model.state.collectAsStateWithLifecycle()
                                LifecycleResumeEffect(Unit) {
                                    model.refresh()
                                    onPauseOrDispose { }
                                }
                                ReportsRoute(model, state) { navController.popBackStack(route.pattern, inclusive = true) }
                            }
                            else -> {
                                val back = { navController.popBackStack(route.pattern, inclusive = true); Unit }
                                val shown = currentMe?.let {
                                    SettingsRoute(route, it, navController::navigate, back, onSignOut, onLanguage) ||
                                        SchoolsRoute(route, navController::navigate, back, onSignOut, onLanguage) ||
                                        StudentsRoute(route, entry.arguments?.getString(STUDENT_ID), it, navController::navigate, { navController.popBackStack(Route.StudentList.pattern, inclusive = false) }, back) ||
                                        WhatsappRoute(route, it, navController::navigate, { next -> navController.popBackStack(Route.Home.pattern, inclusive = false); next?.let(navController::navigate) }, back) ||
                                        DiaryRoute(route, it, navController::navigate, back) ||
                                        ExamsRoute(route, it, navController::navigate, back)
                                } == true
                                if (!shown) PlaceholderScreen(route = route, onBack = onBack)
                            }
                        } }
                    }
                }
            }
        }
        if (savedAt != null && role != null && role != Role.GATE) SavedCopy(savedAt, if (showTabs) Modifier else Modifier.navigationBarsPadding())
        if (showTabs) TabBar(tabs, selected!!, teacher = role == Role.TEACHER, ::goTab)
    }
}

/** One line on every screen, so that nobody takes an older list for today's. */
@Composable
private fun SavedCopy(at: Instant, modifier: Modifier) {
    val locale = LocalConfiguration.current.locales[0]
    val time = "${SchoolTime.shortDate(at.atZone(SchoolTime.zone).toLocalDate(), locale)}, ${SchoolTime.clock("$at", locale)}"
    Text(
        stringResource(UiR.string.ui_saved_copy, time), Modifier.fillMaxWidth().background(RegisterColors.LightAmber).then(modifier).padding(horizontal = 16.dp, vertical = 6.dp),
        color = RegisterColors.Amber, style = MaterialTheme.typography.bodySmall,
    )
}

/** A test puts its own cards here, because there is no camera where it runs. */
@VisibleForTesting
internal var camera: CardCamera = { onCard, modifier -> CameraScanner(onCard, modifier) }

@Composable
private fun TakeAttendance(scanFirst: Boolean, onBack: () -> Unit) {
    val model = hiltViewModel<MarkViewModel>()
    val state by model.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { if (scanFirst) model.startScanning() }
    LifecycleResumeEffect(Unit) {
        model.resumed()
        onPauseOrDispose { }
    }
    MarkScreen(state, model::mark, model::save, model::cancelReason, model::choose, model::open, onBack, camera, model::scan, model::card, model::present)
}

/** Nothing is asked first: the card says which class it is. With only one class, its list stands below the camera. */
@Composable
private fun ScanCards(onOpen: (String) -> Unit, onBack: () -> Unit) {
    val model = hiltViewModel<CardsViewModel>()
    val state by model.state.collectAsStateWithLifecycle()
    if (state.sections?.size == 1) return TakeAttendance(scanFirst = true, onBack)
    LifecycleResumeEffect(Unit) {
        model.resumed()
        onPauseOrDispose { }
    }
    CardsScreen(state, camera, CardsActions(model::card, model::check, model::scanMore, model::save, { onOpen(it.sectionId) }), onBack)
}

@Composable
private fun Gate(onSignOut: () -> Unit, onLanguage: (String) -> Unit) {
    val model = hiltViewModel<GateViewModel>()
    val last by model.last.collectAsStateWithLifecycle()
    val waiting by model.waiting.collectAsStateWithLifecycle()
    GateScreen(last, waiting, camera, model::card, model::clearProblems, onSignOut, onLanguage)
}
