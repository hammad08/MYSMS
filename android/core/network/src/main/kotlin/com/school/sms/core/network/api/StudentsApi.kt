// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

interface StudentsApi {
    /** Search and filter students. Roles: admin, teacher. */
    @GET("students")
    suspend fun listStudents(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("q") q: String? = null,
        @Query("classId") classId: String? = null,
        @Query("sectionId") sectionId: String? = null,
        @Query("admissionNo") admissionNo: String? = null,
        @Query("sessionId") sessionId: String? = null,
        @Query("unreachable") unreachable: Boolean? = null,
    ): StudentSummaryPage

    /** Add a student (admission number generated if blank). Roles: admin. */
    @POST("students")
    suspend fun createStudent(@Body body: StudentCreate): Student

    /** View a student. Roles: admin, teacher. */
    @GET("students/{id}")
    suspend fun getStudent(@Path("id") id: String): Student

    /** Edit a student (CNIC and consent included). Roles: admin. */
    @PATCH("students/{id}")
    suspend fun updateStudent(
        @Path("id") id: String,
        @Body body: StudentPatch,
    ): Student

    /** Soft-delete a student. Roles: admin. */
    @DELETE("students/{id}")
    suspend fun deleteStudent(@Path("id") id: String)

    /** List guardian contacts. Roles: admin, teacher. */
    @GET("students/{id}/guardians")
    suspend fun listStudentGuardians(@Path("id") id: String): GuardianList

    /** Replace guardian contacts and consent. Roles: admin. */
    @PUT("students/{id}/guardians")
    suspend fun replaceStudentGuardians(
        @Path("id") id: String,
        @Body body: GuardianReplace,
    ): GuardianList

    /** Siblings linked by father's CNIC hash. Roles: admin. */
    @GET("students/{id}/family")
    suspend fun getStudentFamily(@Path("id") id: String): FamilyView

    /** Admission numbers and signed cards for students added without internet. Roles: admin. */
    @POST("students/reserve")
    suspend fun reserveForStudents(@Body body: StudentReserveRequest): StudentReserve

    /** Every student of a section with their whole record, for a phone to keep. Roles: admin, teacher. */
    @GET("sections/{id}/students")
    suspend fun getSectionStudents(@Path("id") id: String): SectionStudents

    /** Undo the deletion of a student. Roles: admin. */
    @POST("students/{id}/restore")
    suspend fun restoreStudent(@Path("id") id: String): Student
}
