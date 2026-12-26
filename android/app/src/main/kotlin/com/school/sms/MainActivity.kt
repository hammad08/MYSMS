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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.school.sms.core.network.SessionState
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.components.ConfirmDialog
import com.school.sms.core.ui.hasNetwork
import com.school.sms.core.ui.theme.SchoolTheme
import com.school.sms.nav.AppNavHost
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.launch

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
        lifecycleScope.launch { repeatOnLifecycle(Lifecycle.State.STARTED) { session.keepUploading() } }
        setContent {
            SchoolTheme {
                Surface(color = MaterialTheme.colorScheme.background) {
                    val state by session.state.collectAsStateWithLifecycle()
                    val waiting by session.waiting.collectAsStateWithLifecycle()
                    var asking by rememberSaveable { mutableStateOf(false) }
                    val savedAt by session.savedAt.collectAsStateWithLifecycle()
                    val locked by session.locked.collectAsStateWithLifecycle()
                    LifecycleResumeEffect(Unit) {
                        session.check()
                        onPauseOrDispose { }
                    }
                    if (locked && state is SessionState.SignedIn) {
                        val trying by session.trying.collectAsStateWithLifecycle()
                        LockedScreen(trying, waiting, session::unlock)
                        return@Surface
                    }
                    AppNavHost(session = state, onSignOut = { if (waiting > 0 || !hasNetwork(this)) asking = true else session.signOut() }, onLanguage = ::changeLanguage, savedAt = savedAt)
                    val reasons = if (!asking) emptyList() else listOfNotNull(
                        if (waiting > 0) pluralStringResource(R.plurals.sign_out_waiting, waiting, waiting) else null,
                        if (!hasNetwork(this)) stringResource(R.string.sign_out_offline) else null,
                    )
                    // The upload has finished while the question was open: nothing is left to ask.
                    if (asking && reasons.isEmpty()) LaunchedEffect(Unit) { asking = false; session.signOut() }
                    if (reasons.isNotEmpty()) {
                        ConfirmDialog(
                            title = stringResource(R.string.sign_out_title),
                            message = reasons.joinToString("\n\n"),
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
