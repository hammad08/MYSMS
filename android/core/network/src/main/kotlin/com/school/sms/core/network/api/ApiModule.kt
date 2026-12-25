// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import com.school.sms.core.network.api
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
internal object ApiModule {
    @Provides @Singleton fun attendanceApi(retrofit: Retrofit): AttendanceApi = retrofit.api()
    @Provides @Singleton fun attendanceReportsApi(retrofit: Retrofit): AttendanceReportsApi = retrofit.api()
    @Provides @Singleton fun auditApi(retrofit: Retrofit): AuditApi = retrofit.api()
    @Provides @Singleton fun authApi(retrofit: Retrofit): AuthApi = retrofit.api()
    @Provides @Singleton fun classSubjectsApi(retrofit: Retrofit): ClassSubjectsApi = retrofit.api()
    @Provides @Singleton fun classesApi(retrofit: Retrofit): ClassesApi = retrofit.api()
    @Provides @Singleton fun diaryApi(retrofit: Retrofit): DiaryApi = retrofit.api()
    @Provides @Singleton fun examsApi(retrofit: Retrofit): ExamsApi = retrofit.api()
    @Provides @Singleton fun gradingApi(retrofit: Retrofit): GradingApi = retrofit.api()
    @Provides @Singleton fun homeApi(retrofit: Retrofit): HomeApi = retrofit.api()
    @Provides @Singleton fun importApi(retrofit: Retrofit): ImportApi = retrofit.api()
    @Provides @Singleton fun messagingApi(retrofit: Retrofit): MessagingApi = retrofit.api()
    @Provides @Singleton fun noticesApi(retrofit: Retrofit): NoticesApi = retrofit.api()
    @Provides @Singleton fun platformApi(retrofit: Retrofit): PlatformApi = retrofit.api()
    @Provides @Singleton fun qRApi(retrofit: Retrofit): QRApi = retrofit.api()
    @Provides @Singleton fun resultsApi(retrofit: Retrofit): ResultsApi = retrofit.api()
    @Provides @Singleton fun schoolsApi(retrofit: Retrofit): SchoolsApi = retrofit.api()
    @Provides @Singleton fun sectionsApi(retrofit: Retrofit): SectionsApi = retrofit.api()
    @Provides @Singleton fun sessionsApi(retrofit: Retrofit): SessionsApi = retrofit.api()
    @Provides @Singleton fun settingsApi(retrofit: Retrofit): SettingsApi = retrofit.api()
    @Provides @Singleton fun staffApi(retrofit: Retrofit): StaffApi = retrofit.api()
    @Provides @Singleton fun studentsApi(retrofit: Retrofit): StudentsApi = retrofit.api()
    @Provides @Singleton fun subjectsApi(retrofit: Retrofit): SubjectsApi = retrofit.api()
    @Provides @Singleton fun usageApi(retrofit: Retrofit): UsageApi = retrofit.api()
}
