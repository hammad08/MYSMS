package com.school.sms.core.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.school.sms.core.ui.R

/** Top app bar; pass [onNavigateBack] to show the back arrow. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SchoolTopAppBar(
    title: String,
    modifier: Modifier = Modifier,
    onNavigateBack: (() -> Unit)? = null,
    subtitle: String? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    val back = onNavigateBack.takeUnless { LocalTabRoot.current }
    TopAppBar(
        title = {
            Column {
                Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (subtitle != null) Text(subtitle, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
            }
        },
        modifier = modifier,
        navigationIcon = {
            if (back != null) {
                IconButton(onClick = back) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.ui_back))
                }
            }
        },
        actions = actions,
        // Two lines need more height with large letters, and Nastaliq letters need far more than Latin ones.
        expandedHeight = LocalConfiguration.current.run {
            if (subtitle == null) TopAppBarDefaults.TopAppBarExpandedHeight
            else (if (locales[0].language == "ur") 100.dp else TopAppBarDefaults.TopAppBarExpandedHeight) * fontScale.coerceAtLeast(1f)
        },
        // On a phone on its side, the camera hole must not cover the back arrow.
        windowInsets = WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Top),
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = MaterialTheme.colorScheme.primary,
            titleContentColor = MaterialTheme.colorScheme.onPrimary,
            navigationIconContentColor = MaterialTheme.colorScheme.onPrimary,
            actionIconContentColor = MaterialTheme.colorScheme.onPrimary,
        ),
    )
}

@SchoolPreview
@Composable
private fun TopAppBarPreview() {
    PreviewHost {
        Scaffold(
            topBar = {
                SchoolTopAppBar(
                    title = "Students",
                    onNavigateBack = {},
                    actions = { TextButton(onClick = {}) { Text("Sign out") } },
                )
            },
        ) { padding ->
            EmptyState(
                title = "Nothing here",
                message = "Preview content",
                modifier = Modifier.padding(padding),
            )
        }
    }
}
