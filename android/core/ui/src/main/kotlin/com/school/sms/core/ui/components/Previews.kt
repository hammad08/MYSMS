package com.school.sms.core.ui.components

import android.content.res.Configuration
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import com.school.sms.core.ui.theme.SchoolTheme

/** Multi-preview: every component preview renders in light and dark. */
@Preview(name = "Light", showBackground = true)
@Preview(name = "Dark", showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
annotation class LightDarkPreviews

@Composable
fun PreviewHost(content: @Composable () -> Unit) {
    SchoolTheme {
        Surface(color = MaterialTheme.colorScheme.background, content = content)
    }
}
