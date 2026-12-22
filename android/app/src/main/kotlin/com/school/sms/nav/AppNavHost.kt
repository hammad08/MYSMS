package com.school.sms.nav

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.school.sms.core.ui.nav.GuardDecision
import com.school.sms.core.ui.nav.Role
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.nav.RouteCatalog
import com.school.sms.core.ui.nav.RouteGuard

/**
 * Hosts every route in [RouteCatalog] with placeholder screens. Every destination is checked
 * against [RouteGuard] for the current [role]: forbidden screens render nothing and the user is
 * redirected (unauthenticated to Login, gate to Scanner, teacher to Home). Changing [role]
 * (sign-in or sign-out) re-runs the check on the current screen.
 */
@Composable
fun AppNavHost(
    role: Role?,
    onSignIn: (Role) -> Unit,
    onSignOut: () -> Unit,
    modifier: Modifier = Modifier,
    navController: NavHostController = rememberNavController(),
) {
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

    NavHost(
        navController = navController,
        startDestination = RouteGuard.homeFor(role).pattern,
        modifier = modifier,
    ) {
        RouteCatalog.all.forEach { route ->
            composable(route.pattern) { entry ->
                if (RouteGuard.decide(currentRole, route) != GuardDecision.Allow) {
                    // Forbidden: draw nothing while the redirect effect runs.
                    Box(Modifier)
                } else {
                    val canGoBack = navController.previousBackStackEntry != null
                    val onBack: (() -> Unit)? = if (canGoBack) ({ navController.popBackStack() }) else null
                    when (route) {
                        Route.Login -> PlaceholderLoginScreen(onSignIn = onSignIn)
                        Route.Home -> PlaceholderHomeScreen(
                            role = currentRole,
                            onOpen = { navController.navigate(it.pattern) },
                            onSignOut = onSignOut,
                        )
                        else -> PlaceholderScreen(
                            route = route,
                            arguments = route.args.associateWith { entry.arguments?.getString(it) },
                            onBack = onBack,
                            onSignOut = if (route == Route.Scanner) onSignOut else null,
                        )
                    }
                }
            }
        }
    }
}
