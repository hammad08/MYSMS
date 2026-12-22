package com.school.sms.nav

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.school.sms.R
import com.school.sms.core.ui.components.EmptyState
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.nav.Route

/** Stand-in for a feature screen until its module provides the real one. */
@Composable
fun PlaceholderScreen(
    route: Route,
    onBack: (() -> Unit)?,
) {
    Scaffold(
        topBar = {
            SchoolTopAppBar(
                title = route.title,
                onNavigateBack = onBack,
            )
        },
    ) { padding ->
        EmptyState(
            title = route.title,
            message = stringResource(R.string.not_built),
            modifier = Modifier.padding(padding),
        )
    }
}
