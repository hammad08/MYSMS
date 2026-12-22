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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.theme.SchoolTheme
import com.school.sms.nav.AppNavHost
import dagger.hilt.android.AndroidEntryPoint

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    private val session: SessionViewModel by viewModels()

    override fun attachBaseContext(newBase: Context) = super.attachBaseContext(AppLanguage.wrap(newBase))

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)) // every header is blue or green
        setContent {
            SchoolTheme {
                Surface(color = MaterialTheme.colorScheme.background) {
                    val state by session.state.collectAsStateWithLifecycle()
                    AppNavHost(session = state, onSignOut = session::signOut, onLanguage = ::changeLanguage)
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
