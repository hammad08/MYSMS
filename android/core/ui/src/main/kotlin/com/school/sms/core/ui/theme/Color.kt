package com.school.sms.core.ui.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

/*
 * Palette: ink-blue (blazer) primary, chalkboard-green secondary, pencil-amber tertiary,
 * on a warm paper background. Brand colours are fixed (no dynamic colour) so the app
 * looks the same on every device.
 */

internal val LightScheme: ColorScheme = lightColorScheme(
    primary = Color(0xFF1D4E89),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFD6E4FF),
    onPrimaryContainer = Color(0xFF001B3E),
    secondary = Color(0xFF3F6B5E),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFC0EDDD),
    onSecondaryContainer = Color(0xFF002019),
    tertiary = Color(0xFF8A5100),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFFFDCBA),
    onTertiaryContainer = Color(0xFF2C1600),
    error = Color(0xFFBA1A1A),
    onError = Color(0xFFFFFFFF),
    errorContainer = Color(0xFFFFDAD6),
    onErrorContainer = Color(0xFF410002),
    background = Color(0xFFFBF9F6),
    onBackground = Color(0xFF1B1B1F),
    surface = Color(0xFFFBF9F6),
    onSurface = Color(0xFF1B1B1F),
    surfaceVariant = Color(0xFFE1E2EC),
    onSurfaceVariant = Color(0xFF44474F),
    outline = Color(0xFF74777F),
    outlineVariant = Color(0xFFC4C6D0),
    inverseSurface = Color(0xFF303034),
    inverseOnSurface = Color(0xFFF2F0F4),
    inversePrimary = Color(0xFFAAC7FF),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF5F3F0),
    surfaceContainer = Color(0xFFEFEDEA),
    surfaceContainerHigh = Color(0xFFE9E7E4),
    surfaceContainerHighest = Color(0xFFE3E1DE),
)

internal val DarkScheme: ColorScheme = darkColorScheme(
    primary = Color(0xFFAAC7FF),
    onPrimary = Color(0xFF0B305F),
    primaryContainer = Color(0xFF284777),
    onPrimaryContainer = Color(0xFFD6E4FF),
    secondary = Color(0xFFA5D0C1),
    onSecondary = Color(0xFF0A372D),
    secondaryContainer = Color(0xFF254E43),
    onSecondaryContainer = Color(0xFFC0EDDD),
    tertiary = Color(0xFFFFB870),
    onTertiary = Color(0xFF4A2800),
    tertiaryContainer = Color(0xFF693C00),
    onTertiaryContainer = Color(0xFFFFDCBA),
    error = Color(0xFFFFB4AB),
    onError = Color(0xFF690005),
    errorContainer = Color(0xFF93000A),
    onErrorContainer = Color(0xFFFFDAD6),
    background = Color(0xFF121316),
    onBackground = Color(0xFFE3E2E6),
    surface = Color(0xFF121316),
    onSurface = Color(0xFFE3E2E6),
    surfaceVariant = Color(0xFF44474F),
    onSurfaceVariant = Color(0xFFC4C6D0),
    outline = Color(0xFF8E9099),
    outlineVariant = Color(0xFF44474F),
    inverseSurface = Color(0xFFE3E2E6),
    inverseOnSurface = Color(0xFF303034),
    inversePrimary = Color(0xFF1D4E89),
    surfaceContainerLowest = Color(0xFF0E0F11),
    surfaceContainerLow = Color(0xFF1A1B1F),
    surfaceContainer = Color(0xFF1E1F23),
    surfaceContainerHigh = Color(0xFF292A2D),
    surfaceContainerHighest = Color(0xFF343538),
)

/** Semantic colours Material 3 has no slot for: success, warning, info. */
class SchoolExtendedColors(
    val success: Color,
    val successContainer: Color,
    val onSuccessContainer: Color,
    val warning: Color,
    val warningContainer: Color,
    val onWarningContainer: Color,
    val info: Color,
    val infoContainer: Color,
    val onInfoContainer: Color,
)

internal val LightExtended = SchoolExtendedColors(
    success = Color(0xFF1B6E3A),
    successContainer = Color(0xFFB8F0C8),
    onSuccessContainer = Color(0xFF00210C),
    warning = Color(0xFF8A5100),
    warningContainer = Color(0xFFFFDDB0),
    onWarningContainer = Color(0xFF2C1600),
    info = Color(0xFF00639B),
    infoContainer = Color(0xFFCDE5FF),
    onInfoContainer = Color(0xFF001D32),
)

internal val DarkExtended = SchoolExtendedColors(
    success = Color(0xFF7FD99A),
    successContainer = Color(0xFF005322),
    onSuccessContainer = Color(0xFFB8F0C8),
    warning = Color(0xFFFFB870),
    warningContainer = Color(0xFF693C00),
    onWarningContainer = Color(0xFFFFDCBA),
    info = Color(0xFF98CBFF),
    infoContainer = Color(0xFF004A77),
    onInfoContainer = Color(0xFFCDE5FF),
)
