package com.school.sms.core.ui

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource

/**
 * The text of a message. When there was no answer, the phone tells which side is at fault: without a network it is the
 * connection, with one it is the school's server, and checking the connection would not help.
 */
@Composable
fun messageText(@StringRes message: Int): String =
    stringResource(if (message == R.string.ui_offline && hasNetwork(LocalContext.current)) R.string.ui_no_answer else message)

private fun hasNetwork(context: Context): Boolean {
    val manager = context.getSystemService(ConnectivityManager::class.java)
    return manager.getNetworkCapabilities(manager.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
}
