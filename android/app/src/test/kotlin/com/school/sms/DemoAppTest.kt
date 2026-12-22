package com.school.sms

import android.app.Application
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assume.assumeNotNull
import org.junit.BeforeClass
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.InputStream
import java.io.OutputStream
import java.security.Key
import java.security.KeyStoreSpi
import java.security.Provider
import java.security.SecureRandom
import java.security.Security
import java.security.cert.Certificate
import java.security.spec.AlgorithmParameterSpec
import java.util.Collections
import java.util.Date
import java.util.Enumeration
import javax.crypto.KeyGenerator
import javax.crypto.KeyGeneratorSpi
import javax.crypto.SecretKey

/**
 * The whole app, from MainActivity down. The second test signs in to the demo server (`npm run demo` in backend/):
 * DEMO_API_URL=http://localhost:3000/api/v1/ gradle :app:testDebugUnitTest -PschoolApiUrl=http://localhost:3000/api/v1/
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xhdpi")
class DemoAppTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val saved get() = ApplicationProvider.getApplicationContext<Application>().getSharedPreferences("session", 0).getString("value", null)

    @Test fun `opens at sign-in, also after changing the language`() {
        compose.onNodeWithText("اردو").performClick()
        compose.waitUntilAtLeastOneExists(hasText("سائن ان کریں"))
        compose.onNodeWithText("English").performClick()
        compose.waitUntilAtLeastOneExists(hasText("Sign in"))
    }

    @Test fun `each person signs in to their own screen and out again`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        for ((who, landing) in listOf("teacher" to "Enter marks", "admin" to "Send reports", "gate" to "Scanner Mode")) {
            compose.waitUntilAtLeastOneExists(hasText("Email") and hasSetTextAction(), WAIT)
            compose.onNode(hasText("Email") and hasSetTextAction()).performTextInput("$who@demo.test")
            compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput("demo-password")
            compose.onNodeWithText("Sign in").performClick()
            compose.waitUntilAtLeastOneExists(hasText(landing), WAIT)
            assertFalse("the token is stored as text", saved!!.contains("eyJ"))
            when (who) {
                "teacher" -> {
                    compose.waitUntilAtLeastOneExists(hasText("not marked yet", substring = true) or hasText("is marked", substring = true) or hasText("weekly holiday", substring = true), WAIT)
                    compose.onNodeWithContentDescription("Sign out").performClick()
                }
                "admin" -> {
                    compose.waitUntilAtLeastOneExists(hasText("classes marked", substring = true) or hasText("All classes are marked") or hasText("weekly holiday", substring = true), WAIT)
                    compose.onNodeWithContentDescription("Settings").performClick()
                    compose.onNodeWithText("Sign out").performClick()
                }
                else -> compose.onNodeWithText("Sign out").performClick()
            }
            compose.waitUntilAtLeastOneExists(hasText("Sign in"), WAIT)
            assertNull(saved)
        }
    }

    companion object {
        private const val WAIT = 15_000L

        /** Robolectric has no Android Keystore. This one keeps the keys in memory. */
        @JvmStatic @BeforeClass fun keystore() {
            Security.removeProvider("AndroidKeyStore")
            Security.addProvider(object : Provider("AndroidKeyStore", 1.0, "for tests") {
                init {
                    put("KeyStore.AndroidKeyStore", MemoryKeyStore::class.java.name)
                    put("KeyGenerator.AES", MemoryKeyGenerator::class.java.name)
                }
            })
        }
        internal val keys = mutableMapOf<String, SecretKey>()
    }
}

class MemoryKeyGenerator : KeyGeneratorSpi() {
    private var alias = ""
    override fun engineInit(random: SecureRandom?) = Unit
    override fun engineInit(size: Int, random: SecureRandom?) = Unit
    override fun engineInit(spec: AlgorithmParameterSpec, random: SecureRandom?) { alias = (spec as android.security.keystore.KeyGenParameterSpec).keystoreAlias }
    override fun engineGenerateKey(): SecretKey = KeyGenerator.getInstance("AES", "SunJCE").apply { init(256) }.generateKey().also { DemoAppTest.keys[alias] = it }
}

class MemoryKeyStore : KeyStoreSpi() {
    override fun engineGetKey(alias: String, password: CharArray?): Key? = DemoAppTest.keys[alias]
    override fun engineContainsAlias(alias: String) = alias in DemoAppTest.keys
    override fun engineIsKeyEntry(alias: String) = alias in DemoAppTest.keys
    override fun engineAliases(): Enumeration<String> = Collections.enumeration(DemoAppTest.keys.keys)
    override fun engineSize() = DemoAppTest.keys.size
    override fun engineDeleteEntry(alias: String) { DemoAppTest.keys.remove(alias) }
    override fun engineLoad(stream: InputStream?, password: CharArray?) = Unit
    override fun engineGetCertificateChain(alias: String): Array<Certificate>? = null
    override fun engineGetCertificate(alias: String): Certificate? = null
    override fun engineGetCreationDate(alias: String): Date? = null
    override fun engineSetKeyEntry(alias: String, key: Key, password: CharArray?, chain: Array<out Certificate>?) = Unit
    override fun engineSetKeyEntry(alias: String, key: ByteArray, chain: Array<out Certificate>?) = Unit
    override fun engineSetCertificateEntry(alias: String, cert: Certificate) = Unit
    override fun engineIsCertificateEntry(alias: String) = false
    override fun engineGetCertificateAlias(cert: Certificate): String? = null
    override fun engineStore(stream: OutputStream?, password: CharArray?) = Unit
}
