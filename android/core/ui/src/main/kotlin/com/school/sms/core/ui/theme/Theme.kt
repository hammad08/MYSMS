package com.school.sms.core.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp

/** Spacing scale used by all components. */
object Spacing {
    val xs = 4.dp
    val sm = 8.dp
    val md = 16.dp
    val lg = 24.dp
    val xl = 32.dp
}

/** Controls have 8 dp corners, bottom sheets 12 dp. */
val SchoolShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(8.dp),
    large = RoundedCornerShape(12.dp),
    extraLarge = RoundedCornerShape(12.dp),
)

internal val LocalSchoolColors = staticCompositionLocalOf { RegisterExtended }

/** Access success/warning/info colours: `MaterialTheme.schoolColors.success`. */
val MaterialTheme.schoolColors: SchoolExtendedColors
    @Composable
    @ReadOnlyComposable
    get() = LocalSchoolColors.current

@Composable
fun SchoolTheme(content: @Composable () -> Unit) {
    val urdu = LocalConfiguration.current.locales[0].language == "ur"
    CompositionLocalProvider(LocalSchoolColors provides RegisterExtended, LocalContentColor provides RegisterColors.Ink) {
        MaterialTheme(
            colorScheme = RegisterScheme,
            typography = remember(urdu) { registerTypography(urdu) },
            shapes = SchoolShapes,
            content = content,
        )
    }
}
