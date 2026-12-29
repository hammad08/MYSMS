// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface SchoolsApi {
    /** Create a school and its first admin. Roles: super_admin. */
    @POST("schools")
    suspend fun createSchool(@Body body: SchoolCreate): School

    /** List schools. Roles: super_admin. */
    @GET("schools")
    suspend fun listSchools(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("q") q: String? = null,
        @Query("active") active: Boolean? = null,
    ): SchoolPage

    /** Get a school. Roles: super_admin. */
    @GET("schools/{id}")
    suspend fun getSchool(@Path("id") id: String): School

    /** Update or deactivate a school. Roles: super_admin. */
    @PATCH("schools/{id}")
    suspend fun updateSchool(
        @Path("id") id: String,
        @Body body: SchoolUpdate,
    ): School

    /** Add an admin to a school. Roles: super_admin. */
    @POST("schools/{id}/admins")
    suspend fun createSchoolAdmin(
        @Path("id") id: String,
        @Body body: AdminCreate,
    ): StaffUser

    /** List the admins of a school. Roles: super_admin. */
    @GET("schools/{id}/admins")
    suspend fun listSchoolAdmins(
        @Path("id") id: String,
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
    ): StaffUserPage

    /** Give a school's admin a new password. Roles: super_admin. */
    @PATCH("schools/{id}/admins/{admin_id}")
    suspend fun updateSchoolAdmin(
        @Path("id") id: String,
        @Path("admin_id") adminId: String,
        @Body body: AdminUpdate,
    ): StaffUser
}
