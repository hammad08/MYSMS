package com.school.sms.core.network

import android.content.Context
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

/** The server address is set at build time: `-PschoolApiUrl=https://.../api/v1/`. */
@Module
@InstallIn(SingletonComponent::class)
internal object NetworkModule {
    @Provides
    @Singleton
    fun retrofit(tokens: TokenStore): Retrofit = createRetrofit(BuildConfig.API_URL.toHttpUrl(), tokens)

    @Provides
    @Singleton
    fun signOutCall() = SignOutCall(BuildConfig.API_URL.toHttpUrl(), plainClient())

    @Provides
    @Singleton
    fun tokenStore(session: SessionStore): TokenStore = session

    @Provides
    @Singleton
    fun secretStore(@ApplicationContext context: Context): SecretStore = KeystoreSecretStore(context)
}

private fun plainClient() = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(READ_TIMEOUT_S, TimeUnit.SECONDS).build()

/** Sending results draws a PDF for every child before the server answers, so reading waits longer than usual. */
private const val READ_TIMEOUT_S = 90L

internal fun createRetrofit(baseUrl: HttpUrl, tokens: TokenStore): Retrofit {
    val plain = plainClient()
    val client = plain.newBuilder().addInterceptor(AuthInterceptor(tokens)).authenticator(TokenRefresher(tokens, baseUrl, plain)).build()
    return Retrofit.Builder().baseUrl(baseUrl).client(client).addConverterFactory(ApiJson.asConverterFactory("application/json; charset=utf-8".toMediaType())).build()
}
