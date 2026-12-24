// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import retrofit2.create
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
internal object ApiModule {
    @Provides @Singleton fun attendanceApi(retrofit: Retrofit): AttendanceApi = retrofit.create()
    @Provides @Singleton fun attendanceReportsApi(retrofit: Retrofit): AttendanceReportsApi = retrofit.create()
    @Provides @Singleton fun auditApi(retrofit: Retrofit): AuditApi = retrofit.create()
    @Provides @Singleton fun authApi(retrofit: Retrofit): AuthApi = retrofit.create()
    @Provides @Singleton fun classSubjectsApi(retrofit: Retrofit): ClassSubjectsApi = retrofit.create()
    @Provides @Singleton fun classesApi(retrofit: Retrofit): ClassesApi = retrofit.create()
    @Provides @Singleton fun diaryApi(retrofit: Retrofit): DiaryApi = retrofit.create()
    @Provides @Singleton fun examsApi(retrofit: Retrofit): ExamsApi = retrofit.create()
    @Provides @Singleton fun gradingApi(retrofit: Retrofit): GradingApi = retrofit.create()
    @Provides @Singleton fun homeApi(retrofit: Retrofit): HomeApi = retrofit.create()
    @Provides @Singleton fun importApi(retrofit: Retrofit): ImportApi = retrofit.create()
    @Provides @Singleton fun messagingApi(retrofit: Retrofit): MessagingApi = retrofit.create()
    @Provides @Singleton fun noticesApi(retrofit: Retrofit): NoticesApi = retrofit.create()
    @Provides @Singleton fun platformApi(retrofit: Retrofit): PlatformApi = retrofit.create()
    @Provides @Singleton fun qRApi(retrofit: Retrofit): QRApi = retrofit.create()
    @Provides @Singleton fun resultsApi(retrofit: Retrofit): ResultsApi = retrofit.create()
    @Provides @Singleton fun schoolsApi(retrofit: Retrofit): SchoolsApi = retrofit.create()
    @Provides @Singleton fun sectionsApi(retrofit: Retrofit): SectionsApi = retrofit.create()
    @Provides @Singleton fun sessionsApi(retrofit: Retrofit): SessionsApi = retrofit.create()
    @Provides @Singleton fun settingsApi(retrofit: Retrofit): SettingsApi = retrofit.create()
    @Provides @Singleton fun staffApi(retrofit: Retrofit): StaffApi = retrofit.create()
    @Provides @Singleton fun studentsApi(retrofit: Retrofit): StudentsApi = retrofit.create()
    @Provides @Singleton fun subjectsApi(retrofit: Retrofit): SubjectsApi = retrofit.create()
    @Provides @Singleton fun usageApi(retrofit: Retrofit): UsageApi = retrofit.create()
}
