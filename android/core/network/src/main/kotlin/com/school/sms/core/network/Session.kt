package com.school.sms.core.network

import com.school.sms.core.network.api.LogoutRequest
import com.school.sms.core.network.api.RefreshRequest
import com.school.sms.core.network.api.TokenPair
import okhttp3.Authenticator
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.Route
import java.io.IOException

/** The two tokens of the signed-in person, [user]. Never log them. */
data class Tokens(val access: String, val refresh: String, val user: String) {
    override fun toString() = "Tokens(hidden)"
}

fun TokenPair.tokens() = Tokens(accessToken, refreshToken, user.id)

/**
 * Where the tokens are kept. Called from network threads. Both changes name the tokens they are about: a refresh that ends
 * after the person signed out, or after someone else signed in, must not touch the new state.
 */
interface TokenStore {
    fun read(): Tokens?

    /** Puts a refreshed sign-in in place of [old]. False when [old] is no longer the current one. */
    fun replace(old: Tokens, new: TokenPair): Boolean

    /** The server no longer accepts [old]: forget it and show the sign-in screen. */
    fun expire(old: Tokens)
}

private const val BEARER = "Bearer "
private fun Request.isSignIn() = url.encodedPath.endsWith("/auth/login") || url.encodedPath.endsWith("/auth/refresh")

internal class AuthInterceptor(private val store: TokenStore) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val tokens = if (request.isSignIn()) null else store.read()
        return chain.proceed(if (tokens == null) request else request.newBuilder().tag(Tokens::class.java, tokens).header("Authorization", BEARER + tokens.access).build())
    }
}

/**
 * When the server answers 401 because the access token ran out, gets a new pair and repeats the request once. A refresh token
 * works only once, so calls that fail together wait for one refresh and share its result.
 */
internal class TokenRefresher(private val store: TokenStore, private val baseUrl: HttpUrl, private val client: OkHttpClient) : Authenticator {
    override fun authenticate(route: Route?, response: Response): Request? {
        val request = response.request
        val used = request.tag(Tokens::class.java) ?: return null
        if (request.isSignIn() || response.priorResponse != null) return null
        val fresh = synchronized(this) {
            val now = store.read() ?: return null // signed out meanwhile
            when {
                now.user != used.user -> null // someone else signed in meanwhile: this is not theirs to repeat
                now.access != used.access -> now
                else -> refresh(now)
            }
        } ?: return null
        return request.newBuilder().header("Authorization", BEARER + fresh.access).build()
    }

    private fun refresh(old: Tokens): Tokens? {
        val body = ApiJson.encodeToString(RefreshRequest.serializer(), RefreshRequest(old.refresh)).toRequestBody("application/json".toMediaType())
        client.newCall(Request.Builder().url(baseUrl.newBuilder().addPathSegments("auth/refresh").build()).post(body).build()).execute().use { r ->
            // Only a clear no ends the session. When the sign-in service is down the person stays signed in and can try again.
            if (r.code == 401 || r.code == 403) {
                store.expire(old)
                return null
            }
            if (!r.isSuccessful) throw IOException("Sign-in service unavailable")
            val pair = try {
                ApiJson.decodeFromString<TokenPair>(r.body?.string().orEmpty())
            } catch (e: IllegalArgumentException) {
                throw IOException("Unreadable answer from the sign-in service", e)
            }
            return if (store.replace(old, pair)) pair.tokens() else null
        }
    }
}

/** Tells the server to forget a sign-in. The phone has already forgotten it, so nobody waits for the answer. */
class SignOutCall internal constructor(private val baseUrl: HttpUrl, private val client: OkHttpClient) {
    fun send(tokens: Tokens) {
        val body = ApiJson.encodeToString(LogoutRequest.serializer(), LogoutRequest(tokens.refresh)).toRequestBody("application/json".toMediaType())
        val request = Request.Builder().url(baseUrl.newBuilder().addPathSegments("auth/logout").build()).header("Authorization", BEARER + tokens.access).post(body).build()
        client.newCall(request).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = Unit
            override fun onResponse(call: Call, response: Response) = response.close()
        })
    }
}
