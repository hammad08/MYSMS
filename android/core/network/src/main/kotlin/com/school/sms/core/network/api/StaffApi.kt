// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface StaffApi {
    /** List teachers. Roles: admin. */
    @GET("teachers")
    suspend fun listTeachers(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("q") q: String? = null,
    ): StaffUserPage

    /** Create a teacher account. Roles: admin. */
    @POST("teachers")
    suspend fun createTeacher(@Body body: TeacherCreate): StaffUser

    /** Get a teacher. Roles: admin. */
    @GET("teachers/{id}")
    suspend fun getTeacher(@Path("id") id: String): StaffUser

    /** Update or deactivate a teacher. Roles: admin. */
    @PATCH("teachers/{id}")
    suspend fun updateTeacher(
        @Path("id") id: String,
        @Body body: TeacherUpdate,
    ): StaffUser

    /** Remove a teacher (soft delete, access revoked). Roles: admin. */
    @DELETE("teachers/{id}")
    suspend fun deleteTeacher(@Path("id") id: String)

    /** List teacher assignments. Roles: admin. */
    @GET("teacher-assignments")
    suspend fun listTeacherAssignments(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("userId") userId: String? = null,
        @Query("sectionId") sectionId: String? = null,
    ): TeacherAssignmentPage

    /** Assign a teacher to a section (and optionally a subject). Roles: admin. */
    @POST("teacher-assignments")
    suspend fun createTeacherAssignment(@Body body: AssignmentWrite): TeacherAssignment

    /** Change an assignment. Roles: admin. */
    @PATCH("teacher-assignments/{id}")
    suspend fun updateTeacherAssignment(
        @Path("id") id: String,
        @Body body: AssignmentPatch,
    ): TeacherAssignment

    /** Remove an assignment. Roles: admin. */
    @DELETE("teacher-assignments/{id}")
    suspend fun deleteTeacherAssignment(@Path("id") id: String)
}
