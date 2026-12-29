package com.school.sms.core.network

import android.content.Context
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import com.school.sms.core.network.api.AttendanceApi
import com.school.sms.core.network.api.DiaryApi
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.NoticesApi
import com.school.sms.core.network.api.MessagingApi
import com.school.sms.core.network.api.QRApi
import com.school.sms.core.network.api.ResultsApi
import com.school.sms.core.network.api.StudentsApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import java.time.Instant
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

/** The server address is set at build time: `-PschoolApiUrl=https://.../api/v1/`. */
@Module
@InstallIn(SingletonComponent::class)
internal object NetworkModule {
    @Provides
    @Singleton
    fun retrofit(tokens: TokenStore, answers: AnswerStore, connection: Connection): Retrofit = createRetrofit(BuildConfig.API_URL.toHttpUrl(), tokens, SavedAnswersInterceptor(answers, tokens, connection, fallback = true))

    @Provides
    @Singleton
    @Fresh
    fun freshRetrofit(tokens: TokenStore, answers: AnswerStore, connection: Connection): Retrofit = createRetrofit(BuildConfig.API_URL.toHttpUrl(), tokens, SavedAnswersInterceptor(answers, tokens, connection, fallback = false))

    @Provides @Fresh fun freshAttendance(@Fresh retrofit: Retrofit): AttendanceApi = retrofit.api()
    @Provides @Fresh fun freshStudents(@Fresh retrofit: Retrofit): StudentsApi = retrofit.api()
    @Provides @Fresh fun freshQr(@Fresh retrofit: Retrofit): QRApi = retrofit.api()
    @Provides @Fresh fun freshExams(@Fresh retrofit: Retrofit): ExamsApi = retrofit.api()
    @Provides @Fresh fun freshResults(@Fresh retrofit: Retrofit): ResultsApi = retrofit.api()
    @Provides @Fresh fun freshMessages(@Fresh retrofit: Retrofit): MessagingApi = retrofit.api()
    @Provides @Fresh fun freshNotices(@Fresh retrofit: Retrofit): NoticesApi = retrofit.api()
    @Provides @Fresh fun freshDiary(@Fresh retrofit: Retrofit): DiaryApi = retrofit.api()

    @Provides
    @Singleton
    fun connection(@ApplicationContext context: Context): Connection {
        val prefs = context.getSharedPreferences("app", Context.MODE_PRIVATE)
        return Connection(object : LastAnswer {
            override fun read() = prefs.getLong("lastAnswer", 0).takeIf { it > 0 }?.let(Instant::ofEpochMilli)
            override fun write(at: Instant) = prefs.edit().putLong("lastAnswer", at.toEpochMilli()).apply()
        })
    }

    @Provides
    @Singleton
    fun signOutCall() = SignOutCall(BuildConfig.API_URL.toHttpUrl(), plainClient())

    @Provides
    @Singleton
    fun tokenStore(session: SessionStore): TokenStore = session

    @Provides
    @Singleton
    fun secretStore(@ApplicationContext context: Context): SecretStore = KeystoreSecretStore(context, "session")
}

private fun plainClient() = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(READ_TIMEOUT_S, TimeUnit.SECONDS).build()

/** Sending results draws a PDF for every child before the server answers, so reading waits longer than usual. */
private const val READ_TIMEOUT_S = 90L

internal fun createRetrofit(baseUrl: HttpUrl, tokens: TokenStore, saved: Interceptor? = null): Retrofit {
    val plain = plainClient()
    val client = plain.newBuilder().apply { if (saved != null) addInterceptor(saved) }.addInterceptor(AuthInterceptor(tokens)).authenticator(TokenRefresher(tokens, baseUrl, plain)).build()
    return Retrofit.Builder().baseUrl(baseUrl).callFactory(MarkingCalls(client)).addConverterFactory(ApiJson.asConverterFactory("application/json; charset=utf-8".toMediaType())).build()
}
