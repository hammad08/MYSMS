@file:OptIn(ExperimentalTextApi::class)

package com.school.sms.core.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.school.sms.core.ui.R

private fun family(resId: Int, vararg weights: Int) =
    FontFamily(weights.map { Font(resId, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it))) })

val HankenGrotesk = family(R.font.hanken_grotesk, 400, 600, 700)
val NotoNastaliq = family(R.font.noto_nastaliq_urdu, 400, 600, 700)

/** Nastaliq letters stand on a slope: with a normal line height they are cut off. */
private const val URDU_LINE = 1.9f

internal fun registerTypography(urdu: Boolean): Typography {
    fun style(size: Int, line: Int, weight: FontWeight) = TextStyle(
        fontFamily = if (urdu) NotoNastaliq else HankenGrotesk,
        fontWeight = weight,
        fontSize = size.sp,
        lineHeight = if (urdu) (size * URDU_LINE).sp else line.sp,
    )
    val bold = FontWeight.Bold
    val medium = FontWeight.SemiBold
    val normal = FontWeight.Normal
    return Typography(
        displayLarge = style(34, 40, bold), displayMedium = style(34, 40, bold), displaySmall = style(34, 40, bold),
        headlineLarge = style(26, 32, bold), headlineMedium = style(22, 28, bold), headlineSmall = style(20, 26, bold),
        titleLarge = style(20, 26, bold), titleMedium = style(17, 22, bold), titleSmall = style(15, 20, medium),
        bodyLarge = style(16, 22, normal), bodyMedium = style(15, 20, normal), bodySmall = style(14, 18, normal),
        labelLarge = style(17, 22, bold), labelMedium = style(14, 18, medium), labelSmall = style(12, 16, medium),
    )
}
