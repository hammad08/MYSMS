package com.school.sms.core.network

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.ProviderException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** One secret text, kept over restarts. */
interface SecretStore {
    fun read(): String?
    fun write(value: String?)
}

/** Encrypts with a key that the Android Keystore never hands out, so a copy of the app's files is of no use elsewhere. */
class KeystoreSecretStore(context: Context, private val name: String) : SecretStore {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)

    /** Something was written. [read] can still fail, when the phone cannot reach its key. */
    val exists get() = prefs.contains(FIELD)

    override fun read(): String? {
        val stored = prefs.getString(FIELD, null) ?: return null
        return try {
            val bytes = Base64.decode(stored, Base64.NO_WRAP)
            val cipher = Cipher.getInstance(CIPHER)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, IV_BYTES))
            String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES), Charsets.UTF_8)
        } catch (_: GeneralSecurityException) { // the phone lost the key, for example after a restore: sign in again
            null
        } catch (_: ProviderException) { // the keystore of the phone is damaged
            null
        } catch (_: IllegalArgumentException) { // not something this class wrote
            null
        }
    }

    override fun write(value: String?) {
        if (value == null) {
            prefs.edit().remove(FIELD).apply()
            return
        }
        val stored = encrypt(value) ?: run {
            // A damaged key would fail at every sign-in. What it protected is unreadable anyway, so make a new one.
            try { KeyStore.getInstance(PROVIDER).apply { load(null) }.deleteEntry(name) } catch (_: GeneralSecurityException) { }
            encrypt(value)
        }
        // Without a working keystore the sign-in lasts until the app closes; it is never written down unprotected.
        prefs.edit().apply { if (stored == null) remove(FIELD) else putString(FIELD, stored) }.apply()
    }

    private fun encrypt(value: String): String? = try {
        val cipher = Cipher.getInstance(CIPHER)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray()), Base64.NO_WRAP)
    } catch (_: GeneralSecurityException) {
        null
    } catch (_: ProviderException) {
        null
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance(PROVIDER).apply { load(null) }
        (store.getKey(name, null) as SecretKey?)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(name, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).apply { init(spec) }.generateKey()
    }

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val FIELD = "value"
        const val CIPHER = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
    }
}
