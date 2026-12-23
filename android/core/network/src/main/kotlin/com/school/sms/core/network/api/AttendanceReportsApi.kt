// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import okhttp3.ResponseBody
import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

interface AttendanceReportsApi {
    /** Daily report. Roles: admin, teacher. */
    @GET("attendance/daily")
    suspend fun getDailyAttendance(
        @Query("sectionId") sectionId: String,
        @Query("date") date: String,
    ): DailyReport

    /** Monthly report. Roles: admin, teacher. */
    @GET("attendance/monthly")
    suspend fun getMonthlyAttendance(
        @Query("sectionId") sectionId: String,
        @Query("month") month: String,
    ): MonthlyReport

    /** Student-wise report. Roles: admin, teacher. */
    @GET("attendance/student/{id}")
    suspend fun getStudentAttendance(
        @Path("id") id: String,
        @Query("from") from: String? = null,
        @Query("to") to: String? = null,
    ): StudentAttendanceReport

    /** Daily report as CSV. Roles: admin, teacher. */
    @Streaming
    @GET("attendance/daily.csv")
    suspend fun getDailyAttendanceCsv(
        @Query("sectionId") sectionId: String,
        @Query("date") date: String,
    ): ResponseBody

    /** Monthly report as CSV. Roles: admin, teacher. */
    @Streaming
    @GET("attendance/monthly.csv")
    suspend fun getMonthlyAttendanceCsv(
        @Query("sectionId") sectionId: String,
        @Query("month") month: String,
    ): ResponseBody

    /** Student-wise report as CSV. Roles: admin, teacher. */
    @Streaming
    @GET("attendance/student/{id}.csv")
    suspend fun getStudentAttendanceCsv(
        @Path("id") id: String,
        @Query("from") from: String? = null,
        @Query("to") to: String? = null,
    ): ResponseBody
}
