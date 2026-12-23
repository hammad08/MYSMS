// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Query

interface ExamsApi {
    /** Entry progress and publication state per term. Roles: admin, teacher. */
    @GET("exams/terms")
    suspend fun listTermStatus(@Query("sectionId") sectionId: String): TermStatusList

    /** Max marks per subject and term for a class. Roles: admin, teacher. */
    @GET("exams/max-marks")
    suspend fun getMaxMarks(
        @Query("classId") classId: String,
        @Query("term") term: Int? = null,
    ): MaxMarksList

    /** Set max marks per subject and term. Roles: admin. */
    @PUT("exams/max-marks")
    suspend fun putMaxMarks(@Body body: MaxMarksUpdate): MaxMarksList

    /** Marks grid for a section, term and optional subject. Roles: admin, teacher. */
    @GET("exams/marks")
    suspend fun getMarks(
        @Query("sectionId") sectionId: String,
        @Query("term") term: Int,
        @Query("subjectId") subjectId: String? = null,
    ): MarksSheet

    /** Bulk save marks. Roles: admin, teacher. */
    @PUT("exams/marks")
    suspend fun putMarks(@Body body: MarksBulkUpdate): MarksSaveResult

    /** Autosave one mark cell. Roles: admin, teacher. */
    @PATCH("exams/marks")
    suspend fun autosaveMark(@Body body: MarkAutosave): MarksSaveResult

    /** Lock marks and freeze the grading scheme. Roles: admin. */
    @POST("exams/publish")
    suspend fun publishResults(@Body body: PublishRequest): PublicationStatus

    /** Unlock a published term (audited, reason required). Roles: admin. */
    @POST("exams/unpublish")
    suspend fun unpublishResults(@Body body: UnpublishRequest): PublicationStatus
}
