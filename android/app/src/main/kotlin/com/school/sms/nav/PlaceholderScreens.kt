package com.school.sms.nav

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import com.school.sms.core.ui.components.EmptyState
import com.school.sms.core.ui.components.PreviewHost
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.nav.Role
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.nav.RouteCatalog
import com.school.sms.core.ui.nav.RouteGuard
import com.school.sms.core.ui.theme.Spacing

/** Stand-in for a feature screen until its module provides the real one. */
@Composable
fun PlaceholderScreen(
    route: Route,
    arguments: Map<String, String?>,
    onBack: (() -> Unit)?,
    onSignOut: (() -> Unit)?,
) {
    Scaffold(
        topBar = {
            SchoolTopAppBar(
                title = route.title,
                onNavigateBack = onBack,
                actions = {
                    if (onSignOut != null) TextButton(onClick = onSignOut) { Text("Sign out") }
                },
            )
        },
    ) { padding ->
        val detail = if (arguments.isEmpty()) {
            "Placeholder for ${route.pattern}."
        } else {
            "Placeholder for ${route.pattern} with " + arguments.entries.joinToString { "${it.key}=${it.value}" } + "."
        }
        EmptyState(
            title = route.title,
            message = detail,
            modifier = Modifier.padding(padding),
        )
    }
}

/** Temporary sign-in with a role picker. Replaced by feature:auth. */
@Composable
fun PlaceholderLoginScreen(onSignIn: (Role) -> Unit) {
    Scaffold(topBar = { SchoolTopAppBar(title = Route.Login.title) }) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(Spacing.md),
            verticalArrangement = Arrangement.spacedBy(Spacing.sm),
        ) {
            Text("Placeholder sign-in (feature:auth replaces this)", style = MaterialTheme.typography.bodyMedium)
            PrimaryButton("Continue as Admin", onClick = { onSignIn(Role.ADMIN) }, modifier = Modifier.fillMaxWidth())
            SecondaryButton("Continue as Teacher", onClick = { onSignIn(Role.TEACHER) }, modifier = Modifier.fillMaxWidth())
            SecondaryButton("Continue as Gate", onClick = { onSignIn(Role.GATE) }, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** Dashboard stand-in: shows only the tiles the role may open, which demonstrates the guard. */
@Composable
fun PlaceholderHomeScreen(role: Role?, onOpen: (Route) -> Unit, onSignOut: () -> Unit) {
    val tiles = RouteGuard.visible(role, RouteCatalog.homeTiles + Route.SettingsHome)
    Scaffold(
        topBar = {
            SchoolTopAppBar(
                title = Route.Home.title,
                actions = { TextButton(onClick = onSignOut) { Text("Sign out") } },
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(Spacing.md).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(Spacing.sm),
        ) {
            tiles.forEach { route ->
                PrimaryButton(route.title, onClick = { onOpen(route) }, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}

@Preview(name = "Home as teacher", showBackground = true)
@Composable
private fun HomePreview() {
    PreviewHost { PlaceholderHomeScreen(role = Role.TEACHER, onOpen = {}, onSignOut = {}) }
}
