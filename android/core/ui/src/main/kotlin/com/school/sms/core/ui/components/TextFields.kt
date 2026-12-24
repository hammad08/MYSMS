package com.school.sms.core.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.LayoutDirection
import com.school.sms.core.ui.R
import com.school.sms.core.ui.theme.Spacing

/** Text field that shows [error] inline under the field (and marks the field as invalid). */
@Composable
fun SchoolTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    error: String? = null,
    helperText: String? = null,
    enabled: Boolean = true,
    singleLine: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    /** For numbers, email addresses and the like: in Urdu "0300 1234567" would otherwise be shown as "1234567 0300". */
    leftToRight: Boolean = false,
    trailingIcon: (@Composable () -> Unit)? = null,
) {
    val end = LocalLayoutDirection.current == LayoutDirection.Rtl
    val message = error ?: helperText
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier.fillMaxWidth(),
        label = { Text(label) },
        enabled = enabled,
        singleLine = singleLine,
        textStyle = LocalTextStyle.current.run { if (leftToRight) copy(textDirection = TextDirection.Ltr, textAlign = if (end) TextAlign.Right else TextAlign.Left) else this },
        trailingIcon = trailingIcon,
        isError = error != null,
        supportingText = if (message != null) {
            { Text(message) }
        } else {
            null
        },
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        visualTransformation = visualTransformation,
        shape = MaterialTheme.shapes.small,
    )
}

/** Search field with a clear button; typing is reported through [onQueryChange]. */
@Composable
fun SchoolSearchBar(
    query: String,
    onQueryChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String,
) {
    OutlinedTextField(
        value = query,
        onValueChange = onQueryChange,
        modifier = modifier.fillMaxWidth(),
        placeholder = { Text(placeholder) },
        singleLine = true,
        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
        trailingIcon = if (query.isNotEmpty()) {
            {
                IconButton(onClick = { onQueryChange("") }) {
                    Icon(Icons.Default.Close, contentDescription = stringResource(R.string.ui_clear))
                }
            }
        } else {
            null
        },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text),
        colors = OutlinedTextFieldDefaults.colors(focusedContainerColor = Color.White, unfocusedContainerColor = Color.White),
        shape = MaterialTheme.shapes.small,
    )
}

@SchoolPreview
@Composable
private fun TextFieldPreview() {
    PreviewHost {
        Column(Modifier.padding(Spacing.md), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
            SchoolTextField(value = "Aisha Khan", onValueChange = {}, label = "Student name")
            SchoolTextField(value = "03001", onValueChange = {}, label = "WhatsApp number", error = "Enter a full number with country code")
            SchoolTextField(value = "", onValueChange = {}, label = "Admission number", helperText = "Printed on the admission form")
        }
    }
}

@SchoolPreview
@Composable
private fun SearchBarPreview() {
    PreviewHost {
        Column(Modifier.padding(Spacing.md), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
            SchoolSearchBar(query = "", onQueryChange = {}, placeholder = "Name or admission number")
            SchoolSearchBar(query = "Aisha", onQueryChange = {}, placeholder = "Name or admission number")
        }
    }
}
