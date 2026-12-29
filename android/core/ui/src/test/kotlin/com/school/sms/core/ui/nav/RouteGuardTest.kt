package com.school.sms.core.ui.nav

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RouteGuardTest {

    @Test
    fun gateCannotReachStudents() {
        assertEquals(GuardDecision.Redirect(Route.Scanner), RouteGuard.decide(Role.GATE, Route.StudentList))
        assertEquals(GuardDecision.Redirect(Route.Scanner), RouteGuard.decide(Role.GATE, Route.StudentProfile))
    }

    @Test
    fun gateOnlyReachesScanner() {
        assertEquals(GuardDecision.Allow, RouteGuard.decide(Role.GATE, Route.Scanner))
        val allowed = RouteCatalog.all.filter { RouteGuard.canOpen(Role.GATE, it) }
        assertEquals(listOf<Route>(Route.Scanner), allowed)
    }

    @Test
    fun gateIsSentToScannerFromLogin() {
        assertEquals(GuardDecision.Redirect(Route.Scanner), RouteGuard.decide(Role.GATE, Route.Login))
    }

    @Test
    fun teacherCannotReachSettings() {
        val settings = RouteCatalog.all.filter { it.pattern.startsWith("settings") }
        assertTrue(settings.isNotEmpty())
        settings.forEach {
            assertEquals(GuardDecision.Redirect(Route.Home), RouteGuard.decide(Role.TEACHER, it))
        }
    }

    @Test
    fun teacherCannotReachGradingConfig() {
        assertEquals(GuardDecision.Redirect(Route.Home), RouteGuard.decide(Role.TEACHER, Route.ExamsGrading))
    }

    @Test
    fun teacherSeesEverythingButSettings() {
        listOf(Role.ADMIN, Role.TEACHER).forEach { role -> assertEquals(RouteCatalog.tabs(role), RouteGuard.visible(role, RouteCatalog.tabs(role))) }
        listOf(Route.SettingsHome, Route.StudentAdd, Route.StudentImportCsv, Route.StudentQrCard)
            .forEach { assertFalse(it.pattern, RouteGuard.canOpen(Role.TEACHER, it)) }
    }

    @Test
    fun teacherCanUseStaffRoutesAndScanner() {
        assertEquals(GuardDecision.Allow, RouteGuard.decide(Role.TEACHER, Route.StudentList))
        assertEquals(GuardDecision.Allow, RouteGuard.decide(Role.TEACHER, Route.Scanner))
    }

    @Test
    fun unauthenticatedGoesToLogin() {
        RouteCatalog.all.filter { it.access != Access.PUBLIC }.forEach {
            assertEquals(GuardDecision.Redirect(Route.Login), RouteGuard.decide(null, it))
        }
    }

    @Test
    fun unauthenticatedMayOpenPublicRoutes() {
        assertEquals(GuardDecision.Allow, RouteGuard.decide(null, Route.Login))
        assertEquals(GuardDecision.Allow, RouteGuard.decide(null, Route.Splash))
    }

    @Test
    fun adminReachesEverythingExceptLogin() {
        RouteCatalog.all.filter { it != Route.Login && it != Route.Splash && it.access != Access.OWNER_ONLY }.forEach {
            assertEquals(GuardDecision.Allow, RouteGuard.decide(Role.ADMIN, it))
        }
        assertEquals(GuardDecision.Redirect(Route.Home), RouteGuard.decide(Role.ADMIN, Route.Login))
    }

    @Test
    fun ownerReachesOnlyTheSchoolsAndNobodyElseDoes() {
        assertEquals(listOf(Route.Schools, Route.School), RouteCatalog.all.filter { RouteGuard.canOpen(Role.OWNER, it) })
        assertEquals(GuardDecision.Redirect(Route.Schools), RouteGuard.decide(Role.OWNER, Route.StudentList))
        assertEquals(GuardDecision.Redirect(Route.Schools), RouteGuard.decide(Role.OWNER, Route.Login))
        listOf(Role.ADMIN, Role.TEACHER, Role.GATE, null).forEach { role -> assertFalse("$role", RouteGuard.canOpen(role, Route.Schools) || RouteGuard.canOpen(role, Route.School)) }
    }

    @Test
    fun tabsStayOnTheFirstScreenOfEachPart() {
        assertEquals(Route.SendNoticeCompose, RouteCatalog.tabOf(Role.ADMIN, Route.SendNoticeCompose))
        assertEquals("a teacher's notices are not a tab", null, RouteCatalog.tabOf(Role.TEACHER, Route.SendNoticeCompose))
        assertEquals(Route.Home, RouteCatalog.tabOf(Role.ADMIN, Route.SettingsTeachers))
        assertEquals(null, RouteCatalog.tabOf(Role.ADMIN, Route.StudentAdd))
        assertEquals(null, RouteCatalog.tabOf(Role.GATE, Route.Scanner))
    }

    @Test
    fun homeForRole() {
        assertEquals(Route.Login, RouteGuard.homeFor(null))
        assertEquals(Route.Scanner, RouteGuard.homeFor(Role.GATE))
        assertEquals(Route.Home, RouteGuard.homeFor(Role.TEACHER))
        assertEquals(Route.Home, RouteGuard.homeFor(Role.ADMIN))
    }

    @Test
    fun patternsAreUniqueAndCatalogHasEverySection7Area() {
        assertEquals(RouteCatalog.all.size, RouteCatalog.all.map { it.pattern }.toSet().size)
        listOf("students", "exams", "attendance", "diary", "send-reports", "send-notice", "settings", "scanner", "login")
            .forEach { prefix ->
                assertTrue(prefix, RouteCatalog.all.any { it.pattern.startsWith(prefix) })
            }
    }

    @Test
    fun pathSubstitutesArguments() {
        assertEquals(listOf("studentId"), Route.StudentProfile.args)
        assertEquals("students/profile/42", Route.StudentProfile.path("42"))
        assertEquals("exams/term/3/marks/7/B", Route.ExamsMarksEntry.path("3", "7", "B"))
        assertEquals(Route.StudentProfile, RouteCatalog.fromPattern("students/profile/{studentId}"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun pathRejectsWrongArgumentCount() {
        Route.StudentProfile.path()
    }
}
