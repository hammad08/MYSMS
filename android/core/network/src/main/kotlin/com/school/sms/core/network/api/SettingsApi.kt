// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.PUT
import retrofit2.http.Query

interface SettingsApi {
    /** Own school profile and defaults. Roles: admin, teacher. */
    @GET("settings/school")
    suspend fun getSchoolSettings(): School

    /** Update school name or default language. Roles: admin. */
    @PATCH("settings/school")
    suspend fun updateSchoolSettings(@Body body: SchoolSettingsUpdate): School

    /** Get admission number format. Roles: admin, teacher. */
    @GET("settings/admission-numbering")
    suspend fun getAdmissionNumbering(): AdmissionNumbering

    /** Set admission number format (prefix, year, digits). Roles: admin. */
    @PUT("settings/admission-numbering")
    suspend fun putAdmissionNumbering(@Body body: AdmissionNumbering): AdmissionNumbering

    /** Preview the next generated admission number. Roles: admin. */
    @GET("settings/admission-numbering/preview")
    suspend fun previewAdmissionNumber(@Query("sessionId") sessionId: String? = null): AdmissionNumberPreview

    /** Get late cut-off and weekly off. Roles: admin, teacher. */
    @GET("settings/attendance")
    suspend fun getAttendanceSettings(): AttendanceSettings

    /** Set late cut-off (default 08:30) and weekly off. Roles: admin. */
    @PUT("settings/attendance")
    suspend fun putAttendanceSettings(@Body body: AttendanceSettings): AttendanceSettings
}
