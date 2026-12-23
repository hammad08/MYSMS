package com.school.sms

import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.components.ConfirmDialog
import com.school.sms.core.ui.theme.SchoolTheme
import com.school.sms.nav.AppNavHost
import dagger.hilt.android.AndroidEntryPoint

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    private val session: SessionViewModel by viewModels()

    /** The context itself must stay the one that Android made for this activity: printing, for one, refuses any other. */
    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(newBase)
        applyOverrideConfiguration(AppLanguage.configuration(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)) // every header is blue or green
        setContent {
            SchoolTheme {
                Surface(color = MaterialTheme.colorScheme.background) {
                    val state by session.state.collectAsStateWithLifecycle()
                    val waiting by session.waiting.collectAsStateWithLifecycle()
                    var asking by rememberSaveable { mutableStateOf(false) }
                    AppNavHost(session = state, onSignOut = { if (waiting > 0) asking = true else session.signOut() }, onLanguage = ::changeLanguage)
                    if (asking) {
                        ConfirmDialog(
                            title = stringResource(R.string.sign_out_title),
                            message = pluralStringResource(R.plurals.sign_out_waiting, waiting, waiting),
                            confirmLabel = stringResource(R.string.sign_out),
                            dismissLabel = stringResource(R.string.stay),
                            onConfirm = { asking = false; session.signOut() },
                            onDismiss = { asking = false },
                        )
                    }
                }
            }
        }
    }

    private fun changeLanguage(language: String) {
        if (language == AppLanguage.current(this)) return
        AppLanguage.choose(this, language)
        recreate()
    }
}
