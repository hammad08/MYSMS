package com.school.sms.core.ui.components

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable

/** Confirmation dialog. Set [destructive] for irreversible actions (delete, revoke, bulk send). */
@Composable
fun ConfirmDialog(
    title: String,
    message: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    confirmLabel: String = "Confirm",
    dismissLabel: String = "Cancel",
    destructive: Boolean = false,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                colors = if (destructive) {
                    ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
                } else {
                    ButtonDefaults.textButtonColors()
                },
            ) { Text(confirmLabel) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(dismissLabel) } },
    )
}

@LightDarkPreviews
@Composable
private fun ConfirmDialogPreview() {
    PreviewHost {
        ConfirmDialog(
            title = "Send to 38 parents?",
            message = "Each parent receives only their own child's Term 1 result on WhatsApp.",
            confirmLabel = "Send",
            onConfirm = {},
            onDismiss = {},
        )
    }
}

@LightDarkPreviews
@Composable
private fun DestructiveConfirmDialogPreview() {
    PreviewHost {
        ConfirmDialog(
            title = "Revoke QR card?",
            message = "The printed card will stop working immediately.",
            confirmLabel = "Revoke",
            destructive = true,
            onConfirm = {},
            onDismiss = {},
        )
    }
}
