package com.school.sms.core.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/** On a phone on its side the camera hole is at the left or the right: nothing may lie under it. */
@Composable
fun Modifier.besideCutout() = windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))

/** Everything below the header of a screen. */
@Composable
fun ColumnScope.PageBody(content: @Composable ColumnScope.() -> Unit) = Column(Modifier.weight(1f).besideCutout(), content = content)
