package com.school.sms.core.ui.components

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import com.school.sms.core.ui.theme.SchoolTheme

/** Every component preview renders in English and Urdu. */
@Preview(name = "English", showBackground = true)
@Preview(name = "Urdu", showBackground = true, locale = "ur")
annotation class SchoolPreview

@Composable
fun PreviewHost(content: @Composable () -> Unit) {
    SchoolTheme {
        Surface(color = MaterialTheme.colorScheme.background, content = content)
    }
}
