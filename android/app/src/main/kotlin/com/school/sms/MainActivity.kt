package com.school.sms

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.school.sms.core.ui.nav.Role
import com.school.sms.core.ui.theme.SchoolTheme
import com.school.sms.nav.AppNavHost
import dagger.hilt.android.AndroidEntryPoint

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            SchoolTheme {
                Surface(color = MaterialTheme.colorScheme.background) {
                    // Placeholder session state; feature:auth will supply the real role.
                    var role by rememberSaveable { mutableStateOf<Role?>(null) }
                    AppNavHost(
                        role = role,
                        onSignIn = { role = it },
                        onSignOut = { role = null },
                    )
                }
            }
        }
    }
}
