package com.school.sms.core.ui.nav

/** Result of checking whether a role may open a route. */
sealed interface GuardDecision {
    data object Allow : GuardDecision
    data class Redirect(val to: Route) : GuardDecision
}

/**
 * Pure-Kotlin route guard (ARCHITECTURE.md sections 7 and 8).
 * - No session: only public routes, everything else goes to Login.
 * - Gate: Scanner only, everything else goes to Scanner.
 * - Teacher: admin-only routes redirect to Home (and are hidden by [visible]).
 * - Admin: everything of the school.
 * - Owner of the platform: the list of schools and their admins, and no school's own screens.
 * The server enforces the same rules; this only shapes the client.
 */
object RouteGuard {

    /** Where a user lands after sign-in, or when redirected. */
    fun homeFor(role: Role?): Route = when (role) {
        null -> Route.Login
        Role.GATE -> Route.Scanner
        Role.ADMIN, Role.TEACHER -> Route.Home
        Role.OWNER -> Route.Schools
    }

    fun decide(role: Role?, target: Route): GuardDecision {
        if (role == null) {
            return if (target.access == Access.PUBLIC) GuardDecision.Allow else GuardDecision.Redirect(Route.Login)
        }
        // A signed-in user has no business on the login screen.
        if (target == Route.Login || target == Route.Splash) {
            return GuardDecision.Redirect(homeFor(role))
        }
        if (role == Role.GATE) {
            return if (target == Route.Scanner) GuardDecision.Allow else GuardDecision.Redirect(Route.Scanner)
        }
        return if (target.access.allows(role)) GuardDecision.Allow else GuardDecision.Redirect(homeFor(role))
    }

    fun canOpen(role: Role?, target: Route): Boolean = decide(role, target) == GuardDecision.Allow

    /** Filters [routes] to those the role may open, so dashboards can hide tiles. */
    fun visible(role: Role?, routes: List<Route>): List<Route> = routes.filter { canOpen(role, it) }
}
