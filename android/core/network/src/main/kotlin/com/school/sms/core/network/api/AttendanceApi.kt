// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface AttendanceApi {
    /** Mark one student from a QR token (entry scan). Roles: admin, teacher, gate. */
    @POST("attendance/scan")
    suspend fun scanAttendance(@Body body: ScanRequest): ScanResult

    /** Save attendance for a section and date. Roles: admin, teacher. */
    @POST("attendance/manual")
    suspend fun markAttendanceManual(@Body body: ManualRequest): ManualResult

    /** Upload offline entries. Roles: admin, teacher, gate. */
    @POST("attendance/sync")
    suspend fun syncAttendance(@Body body: SyncRequest): SyncResult

    /** Which sections have saved attendance on a day. Roles: admin, teacher. */
    @GET("attendance/status")
    suspend fun getAttendanceStatus(@Query("date") date: String? = null): AttendanceDayStatus

    /** Unscanned students awaiting teacher review. Roles: admin, teacher. */
    @GET("attendance/review")
    suspend fun getAttendanceReview(
        @Query("sectionId") sectionId: String,
        @Query("date") date: String,
    ): ReviewList

    /** Confirm reviewed absent/late/leave for unscanned students. Roles: admin, teacher. */
    @POST("attendance/review/confirm")
    suspend fun confirmAttendanceReview(@Body body: ReviewConfirm): ManualResult

    /** Conflicts from sync. Roles: admin, teacher. */
    @GET("attendance/conflicts")
    suspend fun listAttendanceConflicts(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("sectionId") sectionId: String? = null,
        @Query("resolved") resolved: Boolean? = null,
    ): AttendanceConflictPage

    /** Correct an entry (reason required, audited). Roles: admin, teacher. */
    @PATCH("attendance/{id}")
    suspend fun correctAttendance(
        @Path("id") id: String,
        @Body body: CorrectionRequest,
    ): AttendanceEntry
}
