// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.GET
import retrofit2.http.Query

interface UsageApi {
    /** Messages sent per school and month. Roles: super_admin, admin. */
    @GET("usage")
    suspend fun getUsage(
        @Query("month") month: String? = null,
        @Query("schoolId") schoolId: String? = null,
    ): Usage
}
