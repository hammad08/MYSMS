package com.school.sms.core.ui.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

/**
 * The attendance-register look Hammad approved (ui-design-spec.md): blue for headers and actions, green for what is done or agreed,
 * ruled white paper with a red margin line. There is one light scheme; the mockups have no dark version.
 */
object RegisterColors {
    val Blue = Color(0xFF2A3F9D)
    val Green = Color(0xFF0B6E4F)
    val Ink = Color(0xFF17224A)
    val Quiet = Color(0xFF566080)
    val Red = Color(0xFFB3203A)
    val LightRed = Color(0xFFFCE9EC)
    val Amber = Color(0xFF7A4A00)
    val LightAmber = Color(0xFFFFEFC7)
    val LightBlue = Color(0xFFE9EDFB)
    val LightGreen = Color(0xFFE2F3EB)
    val Rule = Color(0xFFD9E0EF)
    val MarginLine = Color(0xFFE38A9B)
    val ControlBorder = Color(0xFF8B96B5)
    val Ground = Color(0xFFF3F5FB)
}

internal val RegisterScheme: ColorScheme = with(RegisterColors) {
    lightColorScheme(
        primary = Blue,
        onPrimary = Color.White,
        primaryContainer = LightBlue,
        onPrimaryContainer = Ink,
        secondary = Green,
        onSecondary = Color.White,
        secondaryContainer = LightGreen,
        onSecondaryContainer = Ink,
        tertiary = Amber,
        onTertiary = Color.White,
        tertiaryContainer = LightAmber,
        onTertiaryContainer = Amber,
        error = Red,
        onError = Color.White,
        errorContainer = LightRed,
        onErrorContainer = Red,
        background = Color.White,
        onBackground = Ink,
        surface = Color.White,
        onSurface = Ink,
        surfaceVariant = Ground,
        onSurfaceVariant = Quiet,
        surfaceTint = Color.White,
        outline = ControlBorder,
        outlineVariant = Rule,
        inverseSurface = Ink,
        inverseOnSurface = Color.White,
        inversePrimary = LightBlue,
        surfaceContainerLowest = Color.White,
        surfaceContainerLow = Color.White,
        surfaceContainer = Ground,
        surfaceContainerHigh = Color.White,
        surfaceContainerHighest = Ground,
    )
}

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

internal val RegisterExtended = with(RegisterColors) {
    SchoolExtendedColors(
        success = Green, successContainer = LightGreen, onSuccessContainer = Green,
        warning = Amber, warningContainer = LightAmber, onWarningContainer = Amber,
        info = Blue, infoContainer = LightBlue, onInfoContainer = Blue,
    )
}
